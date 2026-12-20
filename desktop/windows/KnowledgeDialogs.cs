using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

// Shared presentation only. Requests continue through the existing authenticated API.
abstract class CapabilityDialog : Form {
    protected readonly Panel body = new Panel { Dock=DockStyle.Fill };
    readonly Label error = new Label { Dock=DockStyle.Fill,ForeColor=Color.Firebrick,AutoEllipsis=true };
    public object Request { get; private set; }
    public object Result { get; private set; }
    public Func<object,Task<object>> Submit { get; set; }
    bool saving;
    protected CapabilityDialog(string title,string explanation,int height) {
        Text=title;Font=new Font("Microsoft YaHei UI",9);ClientSize=new Size(700,height);MinimumSize=new Size(620,height);
        StartPosition=FormStartPosition.CenterParent;
        var root=new TableLayoutPanel { Dock=DockStyle.Fill,Padding=new Padding(20),ColumnCount=1,RowCount=4 };
        root.RowStyles.Add(new RowStyle(SizeType.Absolute,65));root.RowStyles.Add(new RowStyle(SizeType.Percent,100));
        root.RowStyles.Add(new RowStyle(SizeType.Absolute,38));root.RowStyles.Add(new RowStyle(SizeType.Absolute,46));Controls.Add(root);
        root.Controls.Add(new Label { Text=explanation,Dock=DockStyle.Fill },0,0);root.Controls.Add(body,0,1);root.Controls.Add(error,0,2);
        var buttons=new FlowLayoutPanel { Dock=DockStyle.Fill,FlowDirection=FlowDirection.RightToLeft };
        var ok=Program.Button("确认");ok.Click+=async(s,e)=>{buttons.Enabled=false;try { if(await Save())DialogResult=DialogResult.OK; }finally { buttons.Enabled=true; }};
        var cancel=Program.Button("取消");cancel.DialogResult=DialogResult.Cancel;buttons.Controls.Add(ok);buttons.Controls.Add(cancel);
        root.Controls.Add(buttons,0,3);AcceptButton=ok;CancelButton=cancel;
        FormClosing+=(s,e)=>{if(saving)e.Cancel=true;};
    }
    public abstract object BuildRequest();
    public async Task<bool> Save() {
        if(saving)return false;saving=true;body.Enabled=false;
        try { Request=BuildRequest();Result=Submit==null?null:await Submit(Request);return true; }
        catch(Exception ex) { error.Text=ex.Message;return false; }
        finally { body.Enabled=true;saving=false; }
    }
    protected static TableLayoutPanel Fields(Control parent) {
        var table=new TableLayoutPanel { Dock=DockStyle.Fill,ColumnCount=2,AutoScroll=true };
        table.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,145));table.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));parent.Controls.Add(table);return table;
    }
    protected static void Field(TableLayoutPanel table,string label,Control control,int height) {
        int row=table.RowCount++;table.RowStyles.Add(new RowStyle(SizeType.Absolute,height));
        table.Controls.Add(new Label { Text=label,Dock=DockStyle.Fill,Padding=new Padding(0,8,0,0) },0,row);
        control.Dock=DockStyle.Fill;control.Margin=new Padding(3,4,3,4);table.Controls.Add(control,1,row);
    }
    protected static ComboBox Choice(string name) { return new ComboBox { Name=name,DropDownStyle=ComboBoxStyle.DropDownList }; }
    protected static string Required(string value,string label) { if(String.IsNullOrWhiteSpace(value))throw new Exception("请填写"+label+"。");return value.Trim(); }
}

sealed class KnowledgeChoice {
    public readonly string Id;public readonly object Value;readonly string label;
    public KnowledgeChoice(string id,string text,object value) { Id=id;Value=value;label=id+"  "+text; }
    public override string ToString() { return label; }
}

sealed class InboxSettingsForm : CapabilityDialog {
    readonly ComboBox timezone=new ComboBox { Name="timezone",DropDownStyle=ComboBoxStyle.DropDown };
    readonly CheckBox quiet=new CheckBox { Name="quiet",Text="启用安静时段",AutoSize=true };
    readonly NumericUpDown start=new NumericUpDown { Name="start",Minimum=0,Maximum=23 },end=new NumericUpDown { Name="end",Minimum=0,Maximum=23 };
    readonly CheckedListBox groups=new CheckedListBox { Name="groups",CheckOnClick=true,MultiColumn=true,ColumnWidth=80,IntegralHeight=false };
    public InboxSettingsForm(object settings) : base("Kada · 通知与安静时段","按所选时区分组，每组最多一次提示。安静时段内仍可打开收件箱。\n开始与结束小时相同表示全天安静。修改设置不会标记已读。",520) {
        timezone.Items.AddRange(new object[]{"Asia/Shanghai","Asia/Tokyo","Asia/Singapore","Europe/London","America/New_York","America/Los_Angeles","UTC"});
        timezone.Text=Json.Text(settings,"timezone");var q=Json.Get(settings,"quiet");quiet.Checked=Object.Equals(Json.Get(q,"enabled"),true);
        start.Value=Convert.ToDecimal(Json.Get(q,"start"));end.Value=Convert.ToDecimal(Json.Get(q,"end"));
        var selected=Json.Rows(Json.Get(settings,"groups")).Select(Convert.ToInt32).ToArray();
        for(int h=0;h<24;h++)groups.Items.Add(h.ToString("00")+" 时",selected.Contains(h));
        var fields=Fields(body);Field(fields,"时区（IANA 名称）",timezone,38);Field(fields,"安静保护",quiet,36);
        Field(fields,"开始小时",start,38);Field(fields,"结束小时",end,38);Field(fields,"分组小时（选 1–6 个）",groups,115);
        quiet.CheckedChanged+=(s,e)=>{start.Enabled=end.Enabled=quiet.Checked;};start.Enabled=end.Enabled=quiet.Checked;
    }
    public override object BuildRequest() {
        if(groups.CheckedIndices.Count<1||groups.CheckedIndices.Count>6)throw new Exception("请选择 1–6 个分组小时。");
        return new { action="settings",timezone=Required(timezone.Text,"时区"),quiet=new { enabled=quiet.Checked,start=(int)start.Value,end=(int)end.Value },groups=groups.CheckedIndices.Cast<int>().ToArray() };
    }
}

sealed class KnowledgeOfferForm : CapabilityDialog {
    readonly ComboBox source=Choice("source"),kind=Choice("kind");
    readonly TextBox text=new TextBox { Multiline=true,ReadOnly=true,ScrollBars=ScrollBars.Vertical };
    public KnowledgeOfferForm(object[] facts) : base("Kada · 添加来源候选","选择已读取的项目来源，并核对原文。候选保留来源绑定，发布仍需制作草稿和预览。",430) {
        foreach(var fact in facts)source.Items.Add(new KnowledgeChoice(Json.Text(fact,"id"),Json.Text(fact,"text"),fact));
        foreach(var pair in new[]{new[]{"fact","事实"},new[]{"decision","决定"},new[]{"constraint","约束"},new[]{"failure","失败教训"},new[]{"question","待确认问题"}})kind.Items.Add(new KnowledgeChoice(pair[0],pair[1],null));
        kind.SelectedIndex=1;source.SelectedIndexChanged+=(s,e)=>{var selected=source.SelectedItem as KnowledgeChoice;text.Text=selected==null?"":Json.Text(selected.Value,"text");};
        var fields=Fields(body);Field(fields,"来源",source,40);Field(fields,"候选类型",kind,40);Field(fields,"准确原文",text,150);if(source.Items.Count>0)source.SelectedIndex=0;
    }
    public override object BuildRequest() {
        var selected=source.SelectedItem as KnowledgeChoice;if(selected==null)throw new Exception("没有可用来源。请先选择聊天或文档预热，或刷新项目来源。");
        return new { action="offer",boundary="owner:"+Guid.NewGuid().ToString(),kind=((KnowledgeChoice)kind.SelectedItem).Id,text=Json.Text(selected.Value,"text"),refs=new[]{selected.Id} };
    }
}

sealed class PortablePathForm : CapabilityDialog {
    readonly TextBox path=new TextBox { Name="path" };readonly bool export;
    public string Value { get { return Convert.ToString(BuildRequest()); } }
    public PortablePathForm(bool exporting) : base(exporting?"Kada · 导出项目":"Kada · 导入项目","可以粘贴完整路径或点击浏览。下一步会预览迁移内容，确认前不会写入。\n导出不包含凭据与文件访问授权。导入保留纠正、遗忘和历史，采集保持关闭。",300) {
        export=exporting;var fields=Fields(body);Field(fields,export?"已有导出目录":"项目包完整路径",path,40);
        var browse=Program.Button("浏览…");browse.Click+=(s,e)=>{
            if(export) { using(var dialog=new FolderBrowserDialog { Description="选择单写者迁移目录" }) { if(Directory.Exists(path.Text))dialog.SelectedPath=path.Text;if(dialog.ShowDialog(this)==DialogResult.OK)path.Text=dialog.SelectedPath; } }
            else { using(var dialog=new OpenFileDialog { Filter="Kada 项目包|*.kada-project.json|JSON|*.json" }) { if(dialog.ShowDialog(this)==DialogResult.OK)path.Text=dialog.FileName; } }
        };Field(fields,"选择路径",browse,42);
    }
    public override object BuildRequest() {
        var value=Required(path.Text,"完整路径");if(!Path.IsPathRooted(value)||Path.GetPathRoot(value).Length<3)throw new Exception("请使用完整的绝对路径。");
        value=Path.GetFullPath(value);if(export?!Directory.Exists(value):!File.Exists(value))throw new Exception(export?"导出目录不存在，请选择已有目录。":"项目包不存在，请重新选择。");return value;
    }
}

sealed class KnowledgeMaintenanceForm : CapabilityDialog {
    readonly TabControl tabs=new TabControl { Name="maintenanceTabs",Dock=DockStyle.Fill };
    readonly ComboBox action=Choice("maintenanceAction"),candidate=Choice("candidate"),conflict=Choice("conflict"),winner=Choice("winner"),from=Choice("from"),to=Choice("to");
    readonly CheckBox valid=new CheckBox { Name="valid",Text="确认仍然成立",AutoSize=true };
    readonly DateTimePicker validFrom=DateField("validFrom"),validUntil=DateField("validUntil"),reviewAfter=DateField("reviewAfter");
    readonly TextBox reason=new TextBox { Name="reason",Multiline=true,ScrollBars=ScrollBars.Vertical },conflictReason=new TextBox { Name="conflictReason",Multiline=true },resolutionReason=new TextBox { Name="resolutionReason",Multiline=true };
    readonly CheckedListBox conflictItems=new CheckedListBox { Name="conflictItems",CheckOnClick=true,IntegralHeight=false,HorizontalScrollbar=true };
    readonly object state;
    static DateTimePicker DateField(string name) {
        var picker=new DateTimePicker { Name=name,ShowCheckBox=true,Checked=false,Format=DateTimePickerFormat.Custom,CustomFormat="yyyy-MM-dd HH:mm",Value=DateTime.Now.AddDays(7) };
        picker.ValueChanged+=(s,e)=>{var original=picker.Tag as Tuple<long,DateTime>;if(original!=null&&picker.Value!=original.Item2){picker.Tag=null;picker.CustomFormat="yyyy-MM-dd HH:mm";}};
        return picker;
    }
    static void LoadDate(DateTimePicker picker,object record,string key) {
        var value=Json.Get(record,key);picker.Tag=null;picker.CustomFormat="yyyy-MM-dd HH:mm";
        if(value!=null) {
            var milliseconds=Convert.ToInt64(value);
            try { picker.Value=new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddMilliseconds(milliseconds).ToLocalTime(); }
            catch(ArgumentOutOfRangeException) { picker.Value=picker.MaxDate;picker.CustomFormat="'原值超出日历范围，展开以修改'"; }
            picker.Tag=Tuple.Create(milliseconds,picker.Value);
        }
        picker.Checked=value!=null;
    }
    static void IncludeDate(Dictionary<string,object> request,string key,DateTimePicker picker) {
        if(!picker.Checked)return;
        var original=picker.Tag as Tuple<long,DateTime>;
        request[key]=original!=null&&picker.Value==original.Item2?original.Item1:(long)(picker.Value.ToUniversalTime()-new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc)).TotalMilliseconds;
    }
    TableLayoutPanel Tab(string title) { var page=new TabPage(title);tabs.TabPages.Add(page);return Fields(page); }
    public KnowledgeMaintenanceForm(object projectState,object history,string[] selected) : base("Kada · 知识维护与冲突","从候选、冲突和历史版本中选择。日期按本机时间显示，勾选后生效。\n未勾选的日期表示不设该限制。复核到期或冲突未解决的内容会停止注入。",650) {
        state=projectState;body.Controls.Add(tabs);
        var candidates=Json.Rows(Json.Get(state,"candidates")).Where(x=>Json.Text(x,"status")!="rejected").ToArray();
        foreach(var row in candidates) { var choice=new KnowledgeChoice(Json.Text(row,"id"),Json.Text(row,"text"),row);candidate.Items.Add(choice);conflictItems.Items.Add(choice,selected.Contains(choice.Id)); }
        action.Items.Add(new KnowledgeChoice("validity","设置有效期",null));action.Items.Add(new KnowledgeChoice("reconfirm","重新确认",null));action.SelectedIndex=0;
        var validity=Tab("有效期与复核");Field(validity,"操作",action,40);Field(validity,"候选",candidate,40);Field(validity,"复核结果",valid,36);
        Field(validity,"开始生效时间",validFrom,40);Field(validity,"失效时间",validUntil,40);Field(validity,"下次复核时间",reviewAfter,40);Field(validity,"核对理由（必填）",reason,90);
        candidate.SelectedIndexChanged+=(s,e)=>LoadCandidate();action.SelectedIndexChanged+=(s,e)=>UpdateAction();
        var marking=Tab("标记冲突");Field(marking,"冲突候选（选 2–12 项）",conflictItems,240);Field(marking,"冲突理由（必填）",conflictReason,90);
        var resolving=Tab("解决冲突");Field(resolving,"已有冲突",conflict,50);Field(resolving,"保留的候选",winner,50);Field(resolving,"解决理由（必填）",resolutionReason,100);
        foreach(var row in Json.Rows(Json.Get(state,"conflicts")))conflict.Items.Add(new KnowledgeChoice(Json.Text(row,"id"),Json.Text(row,"reason"),row));
        conflict.SelectedIndexChanged+=(s,e)=>{winner.Items.Clear();var chosen=conflict.SelectedItem as KnowledgeChoice;if(chosen==null)return;var ids=Json.Rows(Json.Get(chosen.Value,"ids")).Select(Convert.ToString).ToArray();foreach(var row in candidates.Where(x=>ids.Contains(Json.Text(x,"id"))))winner.Items.Add(new KnowledgeChoice(Json.Text(row,"id"),Json.Text(row,"text"),row));var saved=Json.Text(chosen.Value,"winner");for(int i=0;i<winner.Items.Count;i++)if(((KnowledgeChoice)winner.Items[i]).Id==saved)winner.SelectedIndex=i;resolutionReason.Text=Json.Text(chosen.Value,"resolutionReason");};
        var versions=Tab("版本对比");Field(versions,"原版本",from,50);Field(versions,"目标版本",to,50);
        foreach(var row in Json.Rows(Json.Get(history,"history"))) { var label=new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddMilliseconds(Convert.ToDouble(Json.Get(row,"at"))).ToLocalTime().ToString("yyyy-MM-dd HH:mm");from.Items.Add(new KnowledgeChoice(Json.Text(row,"id"),label,row));to.Items.Add(new KnowledgeChoice(Json.Text(row,"id"),label,row)); }
        if(candidate.Items.Count>0) { var index=Array.FindIndex(candidates,x=>selected.Contains(Json.Text(x,"id")));candidate.SelectedIndex=index<0?0:index; }
        if(conflict.Items.Count>0)conflict.SelectedIndex=0;if(from.Items.Count>0) { from.SelectedIndex=0;to.SelectedIndex=to.Items.Count-1; }tabs.SelectedIndex=0;UpdateAction();
    }
    void UpdateAction() { bool reviewing=((KnowledgeChoice)action.SelectedItem).Id=="reconfirm";valid.Enabled=reviewing;validFrom.Enabled=!reviewing; }
    void LoadCandidate() { var chosen=candidate.SelectedItem as KnowledgeChoice;if(chosen==null)return;var record=Json.Rows(Json.Get(state,"validity")).FirstOrDefault(x=>Json.Text(x,"id")==chosen.Id);LoadDate(validFrom,record,"validFrom");LoadDate(validUntil,record,"validUntil");LoadDate(reviewAfter,record,"reviewAfter");valid.Checked=!Object.Equals(Json.Get(record,"disabled"),true);reason.Text=Json.Text(record,"reason"); }
    static string Selected(ComboBox box,string label) { var selected=box.SelectedItem as KnowledgeChoice;if(selected==null)throw new Exception("请选择"+label+"。");return selected.Id; }
    public override object BuildRequest() {
        if(tabs.SelectedIndex==0) {
            var request=new Dictionary<string,object> { { "action",Selected(action,"操作") },{ "id",Selected(candidate,"候选") },{ "reason",Required(reason.Text,"核对理由") } };
            if((string)request["action"]=="reconfirm")request["valid"]=valid.Checked;else IncludeDate(request,"validFrom",validFrom);
            IncludeDate(request,"validUntil",validUntil);IncludeDate(request,"reviewAfter",reviewAfter);
            if(request.ContainsKey("validFrom")&&request.ContainsKey("validUntil")&&(long)request["validUntil"]<=(long)request["validFrom"])throw new Exception("失效时间必须晚于开始时间。");return request;
        }
        if(tabs.SelectedIndex==1) { var ids=conflictItems.CheckedItems.Cast<KnowledgeChoice>().Select(x=>x.Id).ToArray();if(ids.Length<2||ids.Length>12)throw new Exception("请选择 2–12 项冲突候选。");return new { action="conflict",ids,reason=Required(conflictReason.Text,"冲突理由") }; }
        if(tabs.SelectedIndex==2)return new { action="resolve",id=Selected(conflict,"已有冲突"),winner=Selected(winner,"保留候选"),reason=Required(resolutionReason.Text,"解决理由") };
        if(tabs.SelectedIndex==3)return new { action="diff",from=Selected(from,"原版本"),to=Selected(to,"目标版本") };
        throw new Exception("请选择维护操作。");
    }
}
