using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed class TextPrompt : Form {
    readonly TextBox input = new TextBox { Multiline=true,ScrollBars=ScrollBars.Vertical,Dock=DockStyle.Fill };
    public string Value { get { return input.Text.Trim(); } }
    public void ReadOnlyPreview() { input.ReadOnly=true; }
    public TextPrompt(string title,string explanation,string label,string initial) {
        Text=title;Font=new Font("Microsoft YaHei UI",9);ClientSize=new Size(600,410);MinimumSize=new Size(500,350);StartPosition=FormStartPosition.CenterParent;
        var root=new TableLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(20),RowCount=4,ColumnCount=1};root.RowStyles.Add(new RowStyle(SizeType.Absolute,100));root.RowStyles.Add(new RowStyle(SizeType.Absolute,26));root.RowStyles.Add(new RowStyle(SizeType.Percent,100));root.RowStyles.Add(new RowStyle(SizeType.Absolute,46));Controls.Add(root);
        root.Controls.Add(new TextBox{Text=explanation.Replace("\r\n","\n").Replace("\n",Environment.NewLine),Multiline=true,ReadOnly=true,Dock=DockStyle.Fill,BorderStyle=BorderStyle.None,ScrollBars=ScrollBars.Vertical},0,0);root.Controls.Add(new Label{Text=label,AutoSize=true},0,1);input.Text=initial;root.Controls.Add(input,0,2);var buttons=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.RightToLeft};var ok=Program.Button("确认");ok.DialogResult=DialogResult.OK;var cancel=Program.Button("取消");cancel.DialogResult=DialogResult.Cancel;buttons.Controls.Add(ok);buttons.Controls.Add(cancel);root.Controls.Add(buttons,0,3);AcceptButton=ok;CancelButton=cancel;
    }
}

sealed class InboxSettingsForm : Form {
    readonly ComboBox timezone=new ComboBox { Name="timezone",DropDownStyle=ComboBoxStyle.DropDown,Dock=DockStyle.Fill };
    readonly CheckBox quiet=new CheckBox { Name="quiet",Text="启用安静时段",AutoSize=true };
    readonly NumericUpDown start=new NumericUpDown { Name="start",Minimum=0,Maximum=23,Dock=DockStyle.Fill },end=new NumericUpDown { Name="end",Minimum=0,Maximum=23,Dock=DockStyle.Fill };
    readonly CheckedListBox groups=new CheckedListBox { Name="groups",CheckOnClick=true,MultiColumn=true,ColumnWidth=80,IntegralHeight=false,Dock=DockStyle.Fill };
    readonly Label error=new Label { Dock=DockStyle.Fill,ForeColor=Color.Firebrick,AutoEllipsis=true };
    readonly Panel body=new Panel { Dock=DockStyle.Fill };
    public object Request { get; private set; }
    public object Result { get; private set; }
    public Func<object,Task<object>> Submit { get; set; }
    bool saving;
    public InboxSettingsForm(object settings) {
        Text="Kada · 通知与安静时段";Font=new Font("Microsoft YaHei UI",9);ClientSize=new Size(660,500);MinimumSize=new Size(580,480);StartPosition=FormStartPosition.CenterParent;
        var root=new TableLayoutPanel { Dock=DockStyle.Fill,Padding=new Padding(20),ColumnCount=1,RowCount=4 };
        root.RowStyles.Add(new RowStyle(SizeType.Absolute,60));root.RowStyles.Add(new RowStyle(SizeType.Percent,100));root.RowStyles.Add(new RowStyle(SizeType.Absolute,36));root.RowStyles.Add(new RowStyle(SizeType.Absolute,46));Controls.Add(root);
        root.Controls.Add(new Label { Text="按所选时区分组，每组最多一次提示。安静时段内仍可打开收件箱。\n开始与结束小时相同表示全天安静。修改设置不会标记已读。",Dock=DockStyle.Fill },0,0);
        root.Controls.Add(body,0,1);root.Controls.Add(error,0,2);
        var table=new TableLayoutPanel { Dock=DockStyle.Fill,ColumnCount=2,AutoScroll=true };table.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,145));table.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));body.Controls.Add(table);
        Action<string,Control,int> field=(label,control,height)=>{int row=table.RowCount++;table.RowStyles.Add(new RowStyle(SizeType.Absolute,height));table.Controls.Add(new Label{Text=label,Dock=DockStyle.Fill,Padding=new Padding(0,8,0,0)},0,row);control.Margin=new Padding(3,4,3,4);table.Controls.Add(control,1,row);};
        timezone.Items.AddRange(new object[]{"Asia/Shanghai","Asia/Tokyo","Asia/Singapore","Europe/London","America/New_York","America/Los_Angeles","UTC"});
        timezone.Text=Json.Text(settings,"timezone");var q=Json.Get(settings,"quiet");quiet.Checked=Object.Equals(Json.Get(q,"enabled"),true);
        start.Value=Convert.ToDecimal(Json.Get(q,"start"));end.Value=Convert.ToDecimal(Json.Get(q,"end"));
        var selected=Json.Rows(Json.Get(settings,"groups")).Select(Convert.ToInt32).ToArray();
        for(int h=0;h<24;h++)groups.Items.Add(h.ToString("00")+" 时",selected.Contains(h));
        field("时区（IANA 名称）",timezone,38);field("安静保护",quiet,36);field("开始小时",start,38);field("结束小时",end,38);field("分组小时（选 1–6 个）",groups,115);
        quiet.CheckedChanged+=(s,e)=>{start.Enabled=end.Enabled=quiet.Checked;};start.Enabled=end.Enabled=quiet.Checked;
        var buttons=new FlowLayoutPanel { Dock=DockStyle.Fill,FlowDirection=FlowDirection.RightToLeft };
        var ok=Program.Button("确认");ok.Click+=async(s,e)=>{buttons.Enabled=false;try{if(await Save())DialogResult=DialogResult.OK;}finally{buttons.Enabled=true;}};
        var cancel=Program.Button("取消");cancel.DialogResult=DialogResult.Cancel;buttons.Controls.Add(ok);buttons.Controls.Add(cancel);root.Controls.Add(buttons,0,3);AcceptButton=ok;CancelButton=cancel;
        FormClosing+=(s,e)=>{if(saving)e.Cancel=true;};
    }
    public object BuildRequest() {
        if(String.IsNullOrWhiteSpace(timezone.Text))throw new Exception("请填写时区。");
        if(groups.CheckedIndices.Count<1||groups.CheckedIndices.Count>6)throw new Exception("请选择 1–6 个分组小时。");
        return new { action="settings",timezone=timezone.Text.Trim(),quiet=new { enabled=quiet.Checked,start=(int)start.Value,end=(int)end.Value },groups=groups.CheckedIndices.Cast<int>().ToArray() };
    }
    public async Task<bool> Save() {
        if(saving)return false;saving=true;body.Enabled=false;
        try { Request=BuildRequest();Result=Submit==null?null:await Submit(Request);return true; }
        catch(Exception ex) { error.Text=ex.Message;return false; }
        finally { body.Enabled=true;saving=false; }
    }
}

sealed class InboxForm : Form {
    readonly Backend api;readonly Action<string> openTask;
    readonly ListView list=new ListView{Dock=DockStyle.Fill,View=View.Details,FullRowSelect=true,MultiSelect=true,HideSelection=false};
    readonly Label status=new Label{Dock=DockStyle.Fill,AutoEllipsis=true};
    object inbox; bool busy;
    public InboxForm(Backend backend,Action<string> open) {
        api=backend;openTask=open;Text="Kada · 收件箱";Font=new Font("Microsoft YaHei UI",9);ClientSize=new Size(800,520);MinimumSize=new Size(700,430);StartPosition=FormStartPosition.CenterParent;
        var root=new TableLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(20),ColumnCount=1,RowCount=4};root.RowStyles.Add(new RowStyle(SizeType.Absolute,38));root.RowStyles.Add(new RowStyle(SizeType.Percent,100));root.RowStyles.Add(new RowStyle(SizeType.Absolute,46));root.RowStyles.Add(new RowStyle(SizeType.Absolute,38));Controls.Add(root);
        root.Controls.Add(new Label{Text="审批、交付与提醒",Font=new Font(Font,FontStyle.Bold),AutoSize=true},0,0);list.Columns.Add("状态",65);list.Columns.Add("类型",95);list.Columns.Add("内容",430);list.Columns.Add("时间",120);root.Controls.Add(list,0,1);
        var buttons=new FlowLayoutPanel{Dock=DockStyle.Fill};Add(buttons,"刷新",async()=>await RefreshItems());Add(buttons,"打开 / 处理",async()=>await OpenSelected());Add(buttons,"标为已读",async()=>await Mark("read"));Add(buttons,"撤销已读",async()=>await Mark("undo"));Add(buttons,"安静时段",async()=>await Settings());root.Controls.Add(buttons,0,2);root.Controls.Add(status,0,3);list.DoubleClick+=async(s,e)=>{if(busy)return;busy=true;try{await OpenSelected();}catch(Exception ex){status.Text=ex.Message;}finally{busy=false;}};Shown+=async(s,e)=>await RefreshItems();
    }
    void Add(Control parent,string title,Func<Task> action){var b=Program.Button(title);b.Click+=async(s,e)=>{if(busy)return;busy=true;try{await action();}catch(Exception ex){status.Text=ex.Message;}finally{busy=false;}};parent.Controls.Add(b);}
    async Task RefreshItems(){inbox=await api.Call("/v1/inbox");list.Items.Clear();foreach(var row in Json.Rows(Json.Get(inbox,"items"))){var item=new ListViewItem(Object.Equals(Json.Get(row,"read"),true)?"已读":"未读"){Tag=row};item.SubItems.Add(Json.Text(row,"kind"));item.SubItems.Add(Json.Text(row,"title"));item.SubItems.Add(new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc).AddMilliseconds(Convert.ToDouble(Json.Get(row,"at"))).ToLocalTime().ToString("MM-dd HH:mm"));list.Items.Add(item);}status.Text=Json.Text(inbox,"unread")+" 条未读"+(Object.Equals(Json.Get(inbox,"quiet"),true)?" · 当前处于安静时段":"")+(Object.Equals(Json.Get(inbox,"partial"),true)?" · 仅展示部分记录":"");}
    async Task Mark(string action){var ids=list.SelectedItems.Cast<ListViewItem>().Select(i=>Json.Text(i.Tag,"id")).ToArray();if(ids.Length==0)return;await api.Call("/v1/inbox",new{action,ids});await RefreshItems();}
    async Task OpenSelected(){if(list.SelectedItems.Count==0)return;var row=list.SelectedItems[0].Tag;var id=Json.Text(row,"taskId");if(id.Length>0){openTask(id);Close();return;}if(Json.Text(row,"kind")=="memory_review"&&Json.Text(row,"entryId").Length>0){var entryId=Json.Text(row,"entryId");var answer=MessageBox.Show(this,Json.Text(row,"title")+"\n\n选「是」批准该提案，选「否」拒绝并保留原状，选「取消」暂不处理。\n（批准后随时可在更多能力中一键撤销）","Kada · 记忆复核",MessageBoxButtons.YesNoCancel);if(answer==DialogResult.Cancel)return;await api.Call("/v1/environment/memory",new{action=answer==DialogResult.Yes?"approve":"reject",id=entryId});await RefreshItems();status.Text=answer==DialogResult.Yes?"已批准该记忆提案（支持一键撤销）":"已拒绝该提案并保留原记忆";}}
    async Task Settings(){using(var form=new InboxSettingsForm(Json.Get(inbox,"settings"))){form.Submit=request=>api.Call("/v1/inbox",request);if(form.ShowDialog(this)!=DialogResult.OK)return;await RefreshItems();}}
}

sealed class MemoryConsentForm : Form {
    readonly Backend api;readonly Label status=new Label{Dock=DockStyle.Fill};readonly CheckBox guidance=new CheckBox{Text="读取约定位置的用户指导与规则",Checked=true,AutoSize=true};readonly CheckBox memory=new CheckBox{Text="读取约定位置的已有 Agent 记忆",Checked=true,AutoSize=true};
    public MemoryConsentForm(Backend backend){api=backend;Text="Kada · 本机记忆授权";Font=new Font("Microsoft YaHei UI",9);ClientSize=new Size(600,350);StartPosition=FormStartPosition.CenterParent;var root=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(22),FlowDirection=FlowDirection.TopDown,WrapContents=false};Controls.Add(root);root.Controls.Add(new Label{Text="选择后才读取已有材料",Font=new Font(Font,FontStyle.Bold),AutoSize=true});root.Controls.Add(new Label{Text="这会启用本机约定目录发现和脱敏摘录。\n本机发现不调用模型，不会导入凭据，也不开启原始字节归档。\n可保持关闭直接使用聊天。",AutoSize=true,Margin=new Padding(0,12,0,14)});root.Controls.Add(guidance);root.Controls.Add(memory);var allow=Program.Button("启用所选本机记忆");allow.Click+=async(s,e)=>{allow.Enabled=false;try{if(!guidance.Checked&&!memory.Checked)throw new Exception("至少选择一类来源。");var portrait=await api.Call("/v1/portrait");if(Json.Text(portrait,"decision")=="disabled"){var config=Json.Obj(Json.Read(File.ReadAllText(Program.ConfigFile)));config["discovery"]=true;File.WriteAllText(Program.ConfigFile,Json.Write(config),new UTF8Encoding(false));await api.Call("/v1/shutdown",new{confirmed=true});for(var attempt=0;attempt<60&&Directory.Exists(Program.Data+".lock");attempt++)await Task.Delay(250);if(Directory.Exists(Program.Data+".lock"))throw new Exception("原后台尚未退出，配置已保存，请稍后重试。");await api.Host(false);}await api.Call("/v1/portrait",new{action="allow",selection=new{guidance=guidance.Checked,memory=memory.Checked}});status.Text="本机记忆已启用，新对话会自动参考相关偏好和项目约定。";}catch(Exception ex){status.Text=ex.Message;}finally{allow.Enabled=true;}};root.Controls.Add(allow);status.MaximumSize=new Size(540,80);status.AutoSize=true;root.Controls.Add(status);}
}

sealed class AutomationForm : Form {
    readonly Backend api;readonly string workspace;readonly Action<string> openTask;
    readonly ComboBox kind=new ComboBox{DropDownStyle=ComboBoxStyle.DropDownList,Dock=DockStyle.Fill};readonly TextBox objective=new TextBox{Dock=DockStyle.Fill,Multiline=true};readonly TextBox key=new TextBox{Dock=DockStyle.Fill,Text="owner-"+Guid.NewGuid().ToString("N").Substring(0,12)};readonly DateTimePicker at=new DateTimePicker{Dock=DockStyle.Fill,Format=DateTimePickerFormat.Custom,CustomFormat="yyyy-MM-dd HH:mm",Value=DateTime.Now.AddMinutes(5)};
    readonly NumericUpDown minutes=new NumericUpDown{Dock=DockStyle.Fill,Minimum=1,Maximum=525600,Value=1440},occurrences=new NumericUpDown{Dock=DockStyle.Fill,Minimum=1,Maximum=10000,Value=1},daily=new NumericUpDown{Dock=DockStyle.Fill,Minimum=1,Maximum=100,Value=2},timeout=new NumericUpDown{Dock=DockStyle.Fill,Minimum=1,Maximum=1440,Value=10};readonly TextBox condition=new TextBox{Dock=DockStyle.Fill},model=new TextBox{Dock=DockStyle.Fill};readonly ComboBox missed=new ComboBox{Dock=DockStyle.Fill,DropDownStyle=ComboBoxStyle.DropDownList};readonly Label status=new Label{Dock=DockStyle.Fill};
    public AutomationForm(Backend backend,string project,Action<string> open){api=backend;workspace=project;openTask=open;Text="Kada · 定时提醒与任务";Font=new Font("Microsoft YaHei UI",9);ClientSize=new Size(650,650);StartPosition=FormStartPosition.CenterParent;var root=new TableLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(22),ColumnCount=2,RowCount=13};root.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,165));root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));Controls.Add(root);for(var i=0;i<13;i++)root.RowStyles.Add(new RowStyle(SizeType.Absolute,i==1?72:i==11?64:36));kind.Items.AddRange(new object[]{"reminder","dream","goal"});kind.SelectedIndex=0;missed.Items.AddRange(new object[]{"latest","skip"});missed.SelectedIndex=0;Row(root,0,"动作类型",kind);Row(root,1,"提醒或目标内容",objective);Row(root,2,"唯一 key",key);Row(root,3,"首次运行（本地时间）",at);Row(root,4,"间隔分钟",minutes);Row(root,5,"最多运行次数",occurrences);Row(root,6,"每日最多运行次数",daily);Row(root,7,"单轮时限分钟",timeout);Row(root,8,"文件变化条件（可选）",condition);Row(root,9,"后台模型（可选）",model);model.Text="";model.AccessibleDescription="provider/modelId，留空沿用当前模型";Row(root,10,"漏跑策略",missed);var note=new Label{Dock=DockStyle.Fill,Text="reminder（提醒）与 dream（夜间记忆整理）均无需模型、0 费用。goal 任务使用累计预算，重叠时跳过。latest 合并漏跑为最近一次，skip 跳过漏跑。后台不等待审批。"};root.Controls.Add(note,0,11);root.SetColumnSpan(note,2);var create=Program.Button("预览并创建");create.Click+=async(s,e)=>{create.Enabled=false;try{await Create();}catch(Exception ex){status.Text=ex.Message;}finally{create.Enabled=true;}};root.Controls.Add(create,0,12);root.Controls.Add(status,1,12);}
    void Row(TableLayoutPanel root,int row,string label,Control control){root.Controls.Add(new Label{Text=label,AutoSize=true,Margin=new Padding(0,8,0,0)},0,row);root.Controls.Add(control,1,row);}
    async Task Create(){var selectedKind=Convert.ToString(kind.SelectedItem);var zeroModel=selectedKind=="reminder"||selectedKind=="dream";var spec=new Dictionary<string,object>{{"key",key.Text.Trim()},{"kind",selectedKind},{"objective",objective.Text.Trim().Length>0?objective.Text.Trim():selectedKind=="dream"?"增量整理本机记忆并生成待确认建议":""},{"at",(long)(at.Value.ToUniversalTime()-new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc)).TotalMilliseconds},{"intervalMs",(long)minutes.Value*60000},{"maxOccurrences",(int)occurrences.Value},{"maxRunsPerDay",(int)daily.Value},{"runTimeoutMs",(long)timeout.Value*60000},{"missed",Convert.ToString(missed.SelectedItem)}};if(condition.Text.Trim().Length>0)spec["conditionPath"]=condition.Text.Trim();if(model.Text.Trim().Length>0){var value=model.Text.Trim();var split=value.IndexOf('/');if(split<=0||split==value.Length-1)throw new Exception("模型请填写 provider/modelId。");spec["model"]=new{provider=value.Substring(0,split),modelId=value.Substring(split+1)};}var config=Json.Read(File.ReadAllText(Program.ConfigFile));var portrait=await api.Call("/v1/portrait");using(var preview=new TextPrompt("确认定时规则与预算","项目 "+workspace+"\n模型 "+(zeroModel?"无需模型":model.Text.Trim().Length>0?model.Text.Trim():Json.Text(portrait,"model"))+"\n累计费用上限 $"+(zeroModel?"0":Json.Text(config,"maxEstimatedCostUsd"))+"，累计 token 上限 "+(Json.Text(config,"maxTotalTokens")==""?"未配置":Json.Text(config,"maxTotalTokens"))+"。\n确认只授权本表显示的规则，不授予额外外部操作权限。","规则预览",Json.Write(spec))){preview.ReadOnlyPreview();if(preview.ShowDialog(this)!=DialogResult.OK)return;var result=await api.Call("/v1/automations",new{spec,workspace,confirmed=true});openTask(Json.Text(result,"id"));Close();}}
}
