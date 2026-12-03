"use strict";
const $=id=>document.getElementById(id);
const tag=(name,text)=>{const node=document.createElement(name);node.textContent=text??"";return node};
const storageKey="exness.single-account.journal.v1";
let state={sizes:{},trades:[],currency:"",archive:{}}, csv, map, selected="", limit=100;
let chosenDay=null, renderedToday="";
let dailyPage=0;
const daysPerPage=7;
async function updateJournal(change){
  function apply(){
    const saved=localStorage.getItem(storageKey);
    let data=saved?JSON.parse(saved):{sizes:{},trades:[],currency:"",archive:{}};
    const today=thaiDay(Date.now());
    const compact=data.compactedOn!==today||!data.archive;
    if(compact)data=mergeHistory(data,[],today).next;
    if(change)data=change(data,today);
    if(change||(saved&&compact))localStorage.setItem(storageKey,JSON.stringify(data));
    state=data;
  }
  if(navigator.locks)await navigator.locks.request(storageKey,apply);
  else apply();
}
async function reloadJournal(){
  try{await updateJournal();render()}
  catch{$("status").textContent="โหลดหรือบันทึกประวัติไม่ได้ กรุณาตรวจพื้นที่จัดเก็บของเบราว์เซอร์"}
}
const num=(n,digits=2)=>new Intl.NumberFormat("en-US",{maximumFractionDigits:digits,minimumFractionDigits:digits,signDisplay:"exceptZero"}).format(Number(n.toFixed(digits)));
const stamp=t=>new Date(t+7*3600000).toISOString().replace("T"," ").slice(0,19);
function colored(el,n,text){el.textContent=text;el.classList.toggle("up",n>0);el.classList.toggle("down",n<0);return el}
function cell(row,text){const td=tag("td",text);row.append(td);return td}
function empty(body,count){const tr=body.insertRow(),td=cell(tr,"ยังไม่มีรายการปิด");td.colSpan=count;td.className="empty"}
function chooseDay(day){
  chosenDay=day===thaiDay(Date.now())?null:day;
  selected="";limit=100;render();
}
function render() {
  renderPortfolio(state);
  const filter=$("instrument").value;
  const symbols=[...new Set([...state.trades.map(t=>t.symbol),...Object.values(state.archive).flatMap(b=>(b.totals??[]).map(([s])=>s))])].sort();
  $("instrument").replaceChildren(new Option("ทุกสินทรัพย์",""),...symbols.map(s=>new Option(s,s)));
  $("instrument").value=filter;
  const trades=state.trades.filter(t=>!filter||t.symbol===filter).sort((a,b)=>b.end-a.end);
  const days=historyDays(state,trades,filter), mix=!filter&&symbols.length>1;
  const today=thaiDay(Date.now());
  renderedToday=today;
  const dates=[today,...days.map(d=>d.key).filter(day=>day!==today)];
  const detailDates=dates.filter(key=>key>=historyLimits(today).detail);
  if(!detailDates.includes(chosenDay))chosenDay=null;
  const day=chosenDay??today;
  const dayLabel=key=>key===today?"วันนี้ · "+key:key;
  $("trade-day").replaceChildren(...detailDates.map(key=>new Option(dayLabel(key),key)));
  $("trade-day").value=day;
  const metrics=[["usd","usd"],["pts","pts"],["wins","win"],["losses","loss"],["wonUSD","wonUSD"]];
  const pointMetrics=[["pts","pts"],["wins","win"],["losses","loss"]];
  for(const [id,key] of metrics){
    if(mix&&pointMetrics.some(([pointId])=>pointId===id)){
      colored($(id),0,"");
      continue;
    }
    const val=days.reduce((n,d)=>n+d[key],0)/(days.length||1);
    colored($(id),val,days.length?num(val):"—");
  }
  $("ptsHint").textContent=mix?"เฉลี่ยตามวันที่ปิดไม้ของแต่ละสินทรัพย์":"จุดบวกรวมกับจุดลบ";
  $("scope").textContent=days.length?days.reduce((count,d)=>count+d.count,0)+" รายการปิดในรอบเดือน · "+days.at(-1).key+" ถึง "+days[0].key:"นำเข้า Closed orders ของบัญชีเดียวเพื่อดูผลการเทรด";
  $("days").textContent="ย้อนหลัง 1 เดือน · เฉลี่ยจาก "+days.length+" วันที่มีรายการปิด"+(mix?" · จำนวนจุดแยกตามสินทรัพย์":"");
  const daily=$("daily");daily.replaceChildren();
  const byDay=new Map(days.map(d=>[d.key,d]));
  const pointsByDate=new Map();
  if(mix){
    for(const symbol of symbols){
      const series=historyDays(state,trades.filter(t=>t.symbol===symbol),symbol);
      for(const [id,key] of pointMetrics){
        const average=series.reduce((sum,d)=>sum+d[key],0)/series.length;
        const line=tag("span");line.className="symbol-average";
        line.append(tag("small",symbol),colored(tag("span"),average,num(average)));
        $(id).append(line);
      }
      for(const row of series){
        if(!pointsByDate.has(row.key))pointsByDate.set(row.key,[]);
        pointsByDate.get(row.key).push({symbol,row});
      }
    }
  }
  const pageCount=Math.ceil(dates.length/daysPerPage);
  dailyPage=Math.max(0,Math.min(dailyPage,pageCount-1));
  $("daily-prev").disabled=dailyPage===0;
  $("daily-next").disabled=dailyPage===pageCount-1;
  $("daily-page").textContent="หน้า "+(dailyPage+1)+" / "+pageCount;
  for(const key of dates.slice(dailyPage*daysPerPage,(dailyPage+1)*daysPerPage)){
    const d=byDay.get(key)??{count:0,win:0,loss:0,pts:0,usd:0};
    const tr=daily.insertRow(),button=tag("button",dayLabel(key));
    button.className="ticket";button.onclick=()=>{chooseDay(key);$("executions").scrollIntoView({block:"start"})};
    if(key===day)tr.className="selected";
    if(detailDates.includes(key))cell(tr).append(button);else cell(tr,dayLabel(key));
    cell(tr,d.count);
    const breakdown=pointsByDate.get(key);
    for(const field of ["win","loss","pts"]){
      const td=cell(tr);
      if(breakdown){
        for(const {symbol,row} of breakdown)td.append(colored(tag("div"),row[field],symbol+" "+num(row[field])));
      }else colored(td,d[field],num(d[field]));
    }
    colored(cell(tr),d.usd,num(d.usd));
  }
  const dayTrades=trades.filter(t=>thaiDay(t.end)===day);
  const active=dayTrades.find(t=>tradeKey(t)===selected)??dayTrades[0];
  const body=$("trades");body.replaceChildren();
  for(const t of dayTrades.slice(0,limit)){
    const tr=body.insertRow(),ticket=tag("button",t.id);
    ticket.type="button";ticket.className="ticket";ticket.onclick=()=>{selected=tradeKey(t);render()};
    if(t===active)tr.className="selected";
    cell(tr).append(ticket);cell(tr,t.symbol);cell(tr,t.side);
    for(const [time,price] of [[t.start,t.entry],[t.end,t.exit]])cell(tr,price.toFixed(3)).append(tag("small",stamp(time)));
    const p=points(t,state.sizes[t.symbol]);colored(cell(tr),p,num(p));colored(cell(tr),t.usd,num(t.usd));
  }
  if(!dayTrades.length){
    empty(body,7);
    $("detail").textContent="ยังไม่มีไม้ที่ปิดใน"+dayLabel(day);
  }
  if(active){
    const t=active, p=points(t,state.sizes[t.symbol]);
    const result=tag("b",t.symbol+" · "+t.side+" #"+t.id);
    const flow=tag("div");flow.className="route";
    const item=(name,price)=>{const el=tag("span",name);el.append(tag("b",price.toFixed(3)));return el};
    flow.append(item("เข้า",t.entry),tag("i"),item("ออก",t.exit));
    $("detail").replaceChildren(result,flow,tag("small",num(p)+" จุด · "+num(t.usd)+" USD · 1 จุด = "+state.sizes[t.symbol]));
  }
  $("more").hidden=dayTrades.length<=limit;
}
function buildSizes(draft={}) {
  const symbols=map.symbol<0?[]:[...new Set(csv.rows.map(r=>r[map.symbol].toUpperCase()).filter(Boolean))];
  const root=$("sizes");root.replaceChildren();
  const known={XAUUSDM:0.001,XAUUSDC:0.001,EURUSDC:0.00001};
  for(const symbol of symbols){
    const label=tag("label","ขนาด 1 จุด · "+symbol),input=document.createElement("input");
    input.type="number";input.min="0";input.step="any";input.dataset.symbol=symbol;
    input.value=draft[symbol]??state.sizes[symbol]??known[symbol]??"";
    input.placeholder="เช่น 0.001";label.append(input);root.append(label);
  }
}
function openImport(data,name) {
  csv=data;map=matchHeaders(csv.headers);
  const root=$("columns");root.replaceChildren();
  for(const [key,[label]] of Object.entries(fields)){
    const box=tag("label",label+(required.includes(key)?" *":"")),sel=tag("select");
    sel.append(new Option("เลือกคอลัมน์",-1),...csv.headers.map((h,i)=>new Option(h,i)));
    sel.value=map[key];sel.onchange=()=>{map[key]=Number(sel.value);if(key==="symbol")buildSizes()};
    box.append(sel);root.append(box);
  }
  const unit=csv.headers[map.pnl]?.match(/\b(USD|USC)\b/i)?.[1]??csv.rows[0][map.currency];
  $("currency").value=unit?.toUpperCase()||state.currency||"";
  $("basis").value=/\bnet\b/i.test(csv.headers[map.pnl]??"")?"net":"gross";
  $("mapping").open=required.some(k=>map[k]<0);
  $("filename").textContent=name+" · "+csv.rows.length+" รายการ · ต้นทุนใช้เครื่องหมายตามไฟล์ ช่องต้นทุนที่ไม่ได้จับคู่คิดเป็น 0";
  $("problem").textContent="";$("importer").hidden=false;buildSizes();
}
$("file").onchange=async event=>{
  const input=event.target,file=input.files[0];if(!file)return;
  $("importer").hidden=true;
  try{
    const data=new Uint8Array(await file.arrayBuffer());
    const encoding=data[0]===255&&data[1]===254?"utf-16le":data[0]===254&&data[1]===255?"utf-16be":"utf-8";
    openImport(parseCsv(new TextDecoder(encoding,{fatal:true}).decode(data)),file.name);
    $("status").textContent="";
  }catch(e){$("status").textContent=e.message}
  input.value="";
};
$("save").onclick=async ()=>{
  $("save").disabled=true;
  try{
    const config={currency:$("currency").value,zone:Number($("zone").value),net:$("basis").value==="net"};
    const incoming=readTrades(csv,map,config);
    const sizes={};
    for(const input of $("sizes").querySelectorAll("input")){
      if(!Number.isFinite(input.valueAsNumber)||input.valueAsNumber<=0)throw Error("ระบุขนาด 1 จุดของ "+input.dataset.symbol);
      sizes[input.dataset.symbol]=input.valueAsNumber;
    }
    let added=0;
    await updateJournal((data,today)=>{
      if(data.currency&&data.currency!==config.currency)throw Error("โปรดใช้ไฟล์ของบัญชีเดิมที่มีหน่วยเงิน "+data.currency);
      const result=mergeHistory({...data,currency:config.currency,sizes:{...data.sizes,...sizes}},incoming,today);
      added=result.added;return result.next;
    });
    limit=100;dailyPage=0;
    $("importer").hidden=true;$("status").textContent="บันทึกแล้ว · เพิ่ม "+added+" รายการ · ตรงกับรายการเดิม "+(incoming.length-added)+" รายการ";
    csv=null;map=null;
    render();
  }catch(e){$("problem").textContent=e.message}finally{$("save").disabled=false}
};
$("cancel").onclick=()=>{$("importer").hidden=true};
$("instrument").onchange=()=>{limit=100;dailyPage=0;selected="";render()};
$("daily-prev").onclick=()=>{dailyPage--;render()};
$("daily-next").onclick=()=>{dailyPage++;render()};
$("trade-day").onchange=()=>chooseDay($("trade-day").value);
$("more").onclick=()=>{limit+=100;render()};
function refreshDate(){
  if(thaiDay(Date.now())!==renderedToday){limit=100;dailyPage=0;selected="";reloadJournal()}
}
window.addEventListener("storage",event=>{if(event.key===storageKey||event.key===null)reloadJournal()});
window.addEventListener("focus",refreshDate);
setInterval(refreshDate,30000);
initPortfolio();
reloadJournal();
