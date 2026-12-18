"use strict";
const capitalKey="exness.single-account.start-usd.v1";
const dollars=new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
const dailyLabel=new Intl.DateTimeFormat("th-TH",{month:"short",day:"numeric",timeZone:"UTC"});
let startCapital=null, portfolioTrades=null, balanceSeries=[], inspectedIndex=0;
let fullSeries=[];
function openingBalanceOn(series,date){
  if(!series.length)return null;
  let low=1,high=series.length;
  while(low<high){
    const mid=Math.floor((low+high)/2);
    if(series[mid].date<date)low=mid+1;else high=mid;
  }
  return series[low-1].balance;
}
function yearSeries(series,year){
  if(!year)return series;
  const first=series.findIndex(p=>p.date?.startsWith(year+"-"));
  if(first<1)return [];
  return [{...series[first-1],date:null},...series.filter(p=>p.date?.startsWith(year+"-"))];
}

function readCapital(){
  const raw=localStorage.getItem(capitalKey);
  const value=Number(raw);
  return raw!==null && raw.trim()!=="" && Number.isFinite(value) && value>=0 ? value : null;
}
function portfolioHistory(data,capital){
  const byDate=new Map(Object.entries(data.archive).map(([date,bucket])=>[date,bucket.usd]));
  for(const t of data.trades){
    const date=thaiDay(t.end);
    byDate.set(date,(byDate.get(date)??0)+t.usd);
  }
  const withdrawalsByDay=new Map();
  for(const item of data.withdrawals??[]){
    if(!withdrawalsByDay.has(item.date))withdrawalsByDay.set(item.date,[]);
    withdrawalsByDay.get(item.date).push(item);
  }
  const targetCents=capital===null?null:Math.round(capital*100);
  let net=0,withdrawnCents=0,recoveredCents=0;
  const ledger=[];
  const series=[{date:null,total:capital,balance:capital}];
  const dates=new Set([...byDate.keys(),...withdrawalsByDay.keys()]);
  for(const date of [...dates].sort()){
    const dailyNet=byDate.get(date)??0;
    net+=dailyNet;
    for(const item of withdrawalsByDay.get(date)??[]){
      const principal=targetCents===null?null:Math.min(item.cents,targetCents-recoveredCents);
      recoveredCents+=principal??0;
      withdrawnCents+=item.cents;
      ledger.push({...item,principal,profit:principal===null?null:item.cents-principal});
    }
    const total=capital===null?null:capital+net;
    series.push({date,dailyNet,total,balance:total===null?null:total-withdrawnCents/100});
  }
  return {net,series,ledger,withdrawnCents,recoveredCents,profitCents:targetCents===null?null:withdrawnCents-recoveredCents};
}
let editingWithdrawal=null, cashBusy=false;
function resetWithdrawal(){
  editingWithdrawal=null;
  $("withdrawal-date").value=thaiDay(Date.now());$("withdrawal-amount").value="";
  $("withdrawal-save").textContent="บันทึกยอดถอน";$("withdrawal-cancel").hidden=true;
}
async function saveWithdrawalRecord(original,replacement){
  if(cashBusy)return;
  cashBusy=true;$("withdrawal-save").disabled=true;
  try{
    await updateJournal(data=>{
      const items=[...(data.withdrawals??[])];
      if(original){
        const index=items.findIndex(item=>item.id===original.id);
        if(index<0||items[index].date!==original.date||items[index].cents!==original.cents)
          throw Error("รายการนี้เปลี่ยนแปลงแล้ว กรุณาเลือกจากประวัติล่าสุด");
        if(replacement)items[index]=replacement;else items.splice(index,1);
      }else items.push(replacement);
      return {...data,withdrawals:items};
    });
    resetWithdrawal();render();
    $("withdrawal-status").textContent=replacement?"บันทึกยอดถอนแล้ว":"ลบรายการถอนแล้ว";
  }catch(e){$("withdrawal-status").textContent="บันทึกไม่สำเร็จ · "+e.message}
  finally{cashBusy=false;$("withdrawal-save").disabled=false}
}
function initWithdrawals(){
  resetWithdrawal();
  const date=$("withdrawal-date");
  const updateMax=()=>{date.max=thaiDay(Date.now())};
  updateMax();date.onfocus=updateMax;
  $("withdrawal-cancel").onclick=resetWithdrawal;
  $("withdrawal-form").onsubmit=event=>{
    event.preventDefault();
    const cents=Math.round($("withdrawal-amount").valueAsNumber*100);
    if(!Number.isSafeInteger(cents)||cents<1||!date.value||date.value>thaiDay(Date.now())){
      $("withdrawal-status").textContent="กรุณาตรวจวันที่ถอนและจำนวนเงิน";return;
    }
    return saveWithdrawalRecord(editingWithdrawal,{id:editingWithdrawal?.id??crypto.randomUUID(),date:date.value,cents});
  };
}
function showWithdrawalLedger(ledger){
  const body=$("withdrawal-list");body.replaceChildren();
  if(!ledger.length){
    const td=cell(body.insertRow(),"ยังไม่มีรายการถอนเงินสด");td.colSpan=5;td.className="empty";return;
  }
  for(const item of [...ledger].reverse()){
    const tr=body.insertRow();cell(tr,item.date);
    for(const cents of [item.cents,item.principal,item.profit])cell(tr,cents===null?"—":dollars.format(cents/100));
    const edit=tag("button","แก้ไข"),remove=tag("button","ลบ");
    edit.className=remove.className="ticket";
    edit.onclick=()=>{
      if(cashBusy)return;
      editingWithdrawal=item;$("withdrawal-date").value=item.date;$("withdrawal-amount").value=(item.cents/100).toFixed(2);
      $("withdrawal-save").textContent="บันทึกการแก้ไข";$("withdrawal-cancel").hidden=false;$("withdrawal-amount").focus();
    };
    remove.onclick=()=>{
      if(!cashBusy&&window.confirm("ลบบันทึกถอน "+dollars.format(item.cents/100)+" USD วันที่ "+item.date+"?"))return saveWithdrawalRecord(item,null);
    };
    cell(tr).append(edit,remove);
  }
}
function initPortfolio(){
  $("loss-editor").ontoggle=()=>{
    if($("loss-editor").open)$("loss-input").value=state.priorLossCents==null?"":(state.priorLossCents/100).toFixed(2);
  };
  $("loss-form").onsubmit=async event=>{
    event.preventDefault();
    const cents=Math.round(Math.abs($("loss-input").valueAsNumber)*100);
    if(!Number.isSafeInteger(cents))return;
    $("loss-save").disabled=true;
    try{
      await updateJournal(data=>({...data,priorLossCents:cents}));
      render();$("loss-editor").open=false;$("loss-status").textContent="บันทึกยอดขาดทุนเดิมแล้ว";
    }catch{$("loss-status").textContent="บันทึกไม่สำเร็จ กรุณาตรวจพื้นที่จัดเก็บของเบราว์เซอร์"}
    finally{$("loss-save").disabled=false}
  };
  initWithdrawals();
  try{startCapital=readCapital()}catch{$("capital-status").textContent="เบราว์เซอร์ไม่อนุญาตให้บันทึกทุนเริ่มต้น"}
  $("capital").value=startCapital??"";
  $("capital-editor").open=startCapital===null;
  $("capital-form").onsubmit=event=>{
    event.preventDefault();
    const value=$("capital").valueAsNumber;
    if(!Number.isFinite(value)||value<0)return;
    try{localStorage.setItem(capitalKey,String(value))}
    catch{$("capital-status").textContent="บันทึกทุนไม่ได้ กรุณาตรวจพื้นที่จัดเก็บของเบราว์เซอร์";return}
    startCapital=value;portfolioTrades=null;
    $("capital-editor").open=false;$("capital-status").textContent="บันทึกทุนเริ่มต้นแล้ว";
    render();
  };
  $("balance-date").onchange=()=>{inspectedIndex=Number($("balance-date").value);drawBalance()};
  $("balance-year").onchange=updateChartPeriod;
  new ResizeObserver(()=>drawBalance()).observe($("balance-plot"));
  window.addEventListener("storage",event=>{
    if(event.key!==capitalKey)return;
    startCapital=readCapital();$("capital").value=startCapital??"";
    portfolioTrades=null;render();
  });
}
function renderPortfolio(data){
  if(portfolioTrades===data)return;
  portfolioTrades=data;
  const {net,series,ledger,withdrawnCents,recoveredCents,profitCents}=portfolioHistory(data,startCapital);
  fullSeries=startCapital===null?[]:series;
  const picker=$("balance-year"),prior=picker.value;
  const years=[...new Set(fullSeries.slice(1).map(p=>p.date.slice(0,4)))].reverse();
  picker.replaceChildren(new Option("ทุกปี",""),...years.map(y=>new Option(y,y)));
  picker.value=years.includes(prior)?prior:"";
  $("balance-now").textContent=startCapital===null?"—":dollars.format(series.at(-1).balance);
  $("balance-base").textContent=startCapital===null?"—":dollars.format(startCapital)+" USD";
  $("balance-total").textContent=startCapital===null?"—":dollars.format(series.at(-1).total)+" USD";
  $("cash-total").textContent=dollars.format(withdrawnCents/100)+" USD";
  $("cash-profit").textContent=profitCents===null?"—":dollars.format(profitCents/100)+" USD";
  $("cash-principal").textContent=startCapital===null?"—":dollars.format(recoveredCents/100)+" / "+dollars.format(startCapital)+" USD";
  const outstanding=startCapital===null?null:Math.round(startCapital*100)-recoveredCents;
  $("cash-recovery").textContent=outstanding===null?"กรอกทุนเริ่มต้นเพื่อดูยอดคืนทุน":outstanding>0?"อีก "+dollars.format(outstanding/100)+" USD จะคืนทุนครบ":startCapital>0?"คืนทุนครบแล้ว":"ทุนเริ่มต้น 0 USD";
  $("cash-line-key").hidden=!ledger.length;
  showWithdrawalLedger(ledger);
  colored($("balance-net"),net,num(net)+" USD");
  const hasPriorLoss=data.priorLossCents!=null;
  const lifetime=net-(data.priorLossCents??0)/100;
  $("prior-loss").textContent=hasPriorLoss?dollars.format(data.priorLossCents/100)+" USD":"ยังไม่ได้ระบุ";
  const currentBalance=series.at(-1).balance;
  let shareText="";
  if(hasPriorLoss){
    shareText=currentBalance>0
      ?dollars.format((data.priorLossCents/100)/currentBalance*100)+"% ของยอดพอร์ตหลังถอน"
      :"คำนวณสัดส่วนได้เมื่อยอดพอร์ตหลังถอนมากกว่า 0";
  }
  $("prior-loss-share").textContent=shareText;
  colored($("lifetime-net"),hasPriorLoss?lifetime:0,hasPriorLoss?num(lifetime)+" USD":"—");
  $("loss-remaining").textContent=hasPriorLoss?dollars.format(Math.max(0,-lifetime))+" USD":"—";
  const recovery=data.priorLossCents>0?Math.min(100,Math.max(0,net*10000/data.priorLossCents)):null;
  $("loss-recovery-percent").textContent=recovery===null?"—":dollars.format(recovery)+"%";
  const percent=startCapital>0?net/startCapital*100:null;
  colored($("balance-return"),percent??0,percent===null?"—":num(percent)+"%");
  $("balance-return").title=startCapital===0?"คำนวณเปอร์เซ็นต์เมื่อทุนเริ่มต้นมากกว่า 0":"ผลตอบแทนเทียบทุนเริ่มต้น";
  updateChartPeriod();
}
function updateChartPeriod(){
  const year=$("balance-year").value;
  balanceSeries=yearSeries(fullSeries,year);
  inspectedIndex=Math.max(0,balanceSeries.length-1);
  $("balance-date").replaceChildren(...balanceSeries.map((p,i)=>new Option(p.date??(year?"ยอดต้นปี":"ทุนเริ่มต้น"),i)).reverse());
  $("balance-inspect").hidden=balanceSeries.length<=1;
  $("balance-empty").hidden=balanceSeries.length>1;
  $("balance-empty").textContent=startCapital===null?"กรอกทุนเริ่มต้นเพื่อดูมูลค่าพอร์ต":"นำเข้า CSV เพื่อดูการเติบโตหลังปิดไม้";
  drawBalance();
}
function chartNode(type,attrs,text){
  const el=document.createElementNS("http://www.w3.org/2000/svg",type);
  for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);
  if(text!==undefined)el.textContent=text;
  return el;
}
function drawBalance(){
  const svg=$("balance-svg");
  svg.replaceChildren();svg.onpointermove=null;
  if(balanceSeries.length<=1){showChartDay(0);return}
  const width=Math.max(260,$("balance-plot").clientWidth),height=200;
  svg.setAttribute("viewBox","0 0 "+width+" "+height);
  const values=balanceSeries.map(p=>p.total);
  let low=Infinity,high=-Infinity;
  for(const p of balanceSeries){low=Math.min(low,p.balance,p.total);high=Math.max(high,p.total,p.balance)}
  const pad=Math.max((high-low)*0.13,0.01);low-=pad;high+=pad;
  const left=8,right=width-Math.max(56,dollars.format(high).length*7.5+12),top=10,bottom=height-30;
  const x=i=>left+(right-left)*i/(values.length-1);
  const y=v=>bottom-(v-low)/(high-low)*(bottom-top);
  const color="#baf28e",cashColor="#f4c279";
  for(let i=0;i<3;i++){
    const value=low+(high-low)*i/2,py=y(value);
    svg.append(chartNode("line",{x1:left,x2:right,y1:py,y2:py,class:"balance-grid"}),
      chartNode("text",{x:right+6,y:py+4,class:"plot-label"},dollars.format(value)));
  }
  const defs=chartNode("defs",{}),gradient=chartNode("linearGradient",{id:"balance-fill",x1:0,y1:0,x2:0,y2:1,gradientUnits:"objectBoundingBox"});
  gradient.append(chartNode("stop",{offset:"0%","stop-color":color,"stop-opacity":".36"}),
    chartNode("stop",{offset:"100%","stop-color":color,"stop-opacity":".015"}));
  defs.append(gradient);svg.append(defs);
  const path=values.map((v,i)=>(i?"L":"M")+x(i).toFixed(2)+" "+y(v).toFixed(2)).join(" ");
  svg.append(chartNode("path",{d:path+" L"+right+" "+bottom+" L"+left+" "+bottom+" Z",fill:"url(#balance-fill)"}),
    chartNode("line",{x1:left,x2:right,y1:y(values[0]),y2:y(values[0]),class:"capital-line"}),
    chartNode("path",{d:path,fill:"none",stroke:color,"stroke-width":2.8,"stroke-linejoin":"round"}));
  const hasCash=!$("cash-line-key").hidden;
  if(hasCash){
    const remaining=balanceSeries.map((p,i)=>(i?"L":"M")+x(i).toFixed(2)+" "+y(p.balance).toFixed(2)).join(" ");
    svg.append(chartNode("path",{d:remaining,fill:"none",stroke:cashColor,"stroke-width":2,"stroke-dasharray":"5 4"}));
  }
  const last=values.length-1, ticks=[0,last];
  if(width>410 && last>=4)ticks.splice(1,0,Math.floor(last/2));
  for(const i of ticks){
    const date=balanceSeries[i].date;
    svg.append(chartNode("text",{x:x(i),y:height-6,"text-anchor":i===0?"start":i===last?"end":"middle",class:"plot-label"},date?dailyLabel.format(new Date(date)):($("balance-year").value?"ยอดต้นปี":"ทุนเริ่มต้น")));
  }
  const cursor=chartNode("line",{y1:top,y2:bottom,class:"balance-cursor"});
  svg.append(cursor);
  const radius=Math.min(4,Math.max(0.8,(right-left)/last/3));
  function marker(cx,cy,r,fill){
    return chartNode("circle",{cx,cy,r,fill,stroke:"#122621","stroke-width":Math.min(1.5,r/2)});
  }
  function drawMarkers(group,i,r){
    const {total,balance}=balanceSeries[i];
    const cx=x(i),cy=y(total);
    group.replaceChildren(marker(cx,cy,r,color));
    if(!hasCash)return;
    // Keep both colors visible when the portfolio values coincide.
    if(Math.abs(cy-y(balance))<r){
      group.append(chartNode("circle",{cx,cy:y(balance),r:r+1,fill:"none",stroke:cashColor,"stroke-width":Math.min(2,r/2)}));
    }else{
      group.append(marker(cx,y(balance),r,cashColor));
    }
  }
  const markers=balanceSeries.map((_,i)=>{
    const group=chartNode("g",{});
    drawMarkers(group,i,radius);
    svg.append(group);
    return group;
  });
  let activeIndex=-1;
  function inspect(i){
    if(activeIndex===i)return;
    if(activeIndex>=0)drawMarkers(markers[activeIndex],activeIndex,radius);
    activeIndex=i;
    drawMarkers(markers[i],i,5.5);
    svg.append(markers[i]);
    inspectedIndex=i;$("balance-date").value=String(i);
    showChartDay(i);
    cursor.setAttribute("x1",x(i));cursor.setAttribute("x2",x(i));
    $("balance-point").textContent=hasCash?"รวม "+dollars.format(values[i])+" · ในพอร์ต "+dollars.format(balanceSeries[i].balance)+" USD":dollars.format(values[i])+" USD";
  }
  inspect(inspectedIndex);
  svg.onpointermove=event=>{
    const box=svg.getBoundingClientRect();
    const px=(event.clientX-box.left)*width/box.width;
    inspect(Math.max(0,Math.min(last,Math.round((px-left)/(right-left)*last))));
  };
}
function showChartDay(i){
  const point=balanceSeries[i];
  const net=point?.date?point.dailyNet:null;
  const opening=balanceSeries[i-1]?.balance;
  const pct=net!==null&&opening>0?100*net/opening:null;
  $("chart-day").textContent=point?.date??"";
  colored($("chart-day-net"),net??0,net===null?"—":num(net)+" USD");
  colored($("chart-day-return"),pct??0,pct===null?"—":num(pct)+"%");
}
