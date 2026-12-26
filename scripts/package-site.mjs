// Produce a static directory with no external release links or invented download URLs.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import assert from 'node:assert/strict'

const {values} = parseArgs({options:{
  files:{type:'string',default:'release-files'},
  out:{type:'string',default:'release-site'},
}})
const input = resolve(values.files), site = resolve(values.out)
process.chdir(fileURLToPath(new URL('../',import.meta.url)))
const git = (...args) => execFileSync('git',args,{encoding:'utf8'}).trim()
const read = file => readFileSync(file,'utf8')
const {version} = JSON.parse(read('package.json'))
assert.match(version,/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/)
const template = read('site/index.html')
const slot = '<script type="application/json" id="kada-downloads">null</script>'
assert.equal(template.split(slot).length,2,'missing or duplicate download manifest')
assert(!existsSync(site),'use a new output directory')
assert(!git('status','--porcelain','--untracked-files=no'),'commit tracked changes before exporting source archives')
const revision = git('rev-parse','HEAD')
const packages = new Map()
for (const [platform,extension] of Object.entries({mac:'dmg',win:'zip',linux:'tar.gz'})) {
  for (const arch of ['arm64','x64']) {
    const id = platform+'-'+arch
    packages.set(id,`Kada-${version}-${id}.${extension}`)
  }
}
packages.set('npm',`kada-ai-kada-${version}.tgz`)
for(const filename of packages.values()) {
  const info = statSync(join(input,filename))
  assert(info.isFile() && info.size>1024*1024, 'missing or incomplete package: '+filename)
}
const downloads = join(site,'downloads')
mkdirSync(downloads,{recursive:true})
const files = []
function include(id,filename) {
  assert(template.includes('data-file="'+id+'"'),'no website entry for '+id)
  const file = readFileSync(join(downloads,filename))
  const sha256 = createHash('sha256').update(file).digest('hex')
  files.push({id,url:'./downloads/'+filename,bytes:file.length,sha256})
  console.log(sha256,filename)
}
for(const [id,filename] of packages){
  copyFileSync(join(input,filename),join(downloads,filename))
  include(id,filename)
}
for(const format of ['zip','tar.gz']){
  const name = `kada-${version}-source.${format}`
  git('archive','--format='+format,`--prefix=kada-${version}/`,'--output='+join(downloads,name),revision)
  include(format==='zip'?'source-zip':'source-tar',name)
}
const sums = files.map(item=>item.sha256+'  '+item.url.split('/').pop()+'\n').join('')
writeFileSync(join(downloads,'SHA256SUMS.txt'),sums)
include('checksums','SHA256SUMS.txt')
const data = JSON.stringify({version,revision,files}).replaceAll('<','\\u003c')
// Static links also work with scripts disabled and under a subdirectory.
let document = template.replace(slot,slot.replace('>null<','>'+data+'<'))
for (const {id,url} of files) {
  const anchor = 'data-file="'+id+'" download'
  assert.equal(document.split(anchor).length,2,'expected a single download for '+id)
  document = document.replace(anchor,anchor+' href="'+url+'"')
}
document = document.replace('</head>', '<noscript><style>#release-files,#developer-files{display:block!important}.pitch .actions,.pitch .proof,#developer-files button,.hero .copy{display:none!important}</style></noscript></head>')
  .replace('<div class="launch">','<div class="launch release">')
  .replace(/(<h2 id="launch-title">).*?<\/h2>/,'$1下载 Kada <small>'+version+'</small></h2>')
writeFileSync(join(site,'index.html'),document)
writeFileSync(join(site,'downloads.json'),data+'\n')
cpSync('site/assets',join(site,'assets'),{recursive:true})
console.log('Static site ready:',site)
