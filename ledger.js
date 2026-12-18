"use strict";
const fields = {
  id: ["เลขรายการ", "ticket|position|position id|position number|order|order id|order number|deal id"],
  symbol: ["สินทรัพย์", "symbol|instrument|asset"],
  side: ["ฝั่ง Buy / Sell", "type|side|direction|order type|trade type|position type"],
  start: ["เวลาเข้า", "open time|opening time|opening date|open date|open date time|opening date time|time open|opened at"],
  end: ["เวลาออก", "close time|closing time|closing date|close date|close date time|closing date time|time close|closed at"],
  entry: ["ราคาเข้า", "open price|opening price|entry price|price open|price in"],
  exit: ["ราคาออก", "close price|closing price|exit price|price close|price out"],
  pnl: ["กำไรขาดทุน", "profit|pnl|p l|profit loss|net profit|net pnl|net p l|net profit loss"],
  commission: ["Commission", "commission|commissions"],
  swap: ["Swap", "swap|swaps|storage"],
  fee: ["ค่าธรรมเนียมอื่น", "fee|fees"],
  volume: ["ปริมาณที่ปิด", "closed volume|volume|lots|lot size|volume lots"],
  currency: ["สกุลเงินกำไร", "account currency|profit currency|currency"]
};
const required = ["id","symbol","side","start","end","entry","exit","pnl"];
const normalize = v => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
function matchHeaders(headers) {
  const names = headers.map(h => normalize(h).replace(/ (usd|usc|utc|gmt)( 0)?$/,""));
  return Object.fromEntries(Object.entries(fields).map(([key,[label,aliases]]) => [
    key, names.findIndex(h => [...aliases.split("|"), normalize(label)].includes(h))
  ]));
}
function parseCsv(text) {
  text = text.replace(/^\uFEFF/,"").trim();
  const head = text.split(/\r?\n/,1)[0].replace(/"[^"]*"/g,"");
  const delimiter = [",",";","\t"].sort((a,b)=>head.split(b).length-head.split(a).length)[0];
  const rows = [];
  let row=[], cell="", quoted=false;
  for (let i=0;i<text.length;i++) {
    const c=text[i];
    if(c==='"') {
      if(quoted && text[i+1]==='"'){cell+='"'; i++} else quoted=!quoted;
    } else if(!quoted && c===delimiter){row.push(cell.trim()); cell=""}
    else if(!quoted && (c==="\n"||c==="\r")){
      if(c==="\r" && text[i+1]==="\n")i++;
      row.push(cell.trim()); if(row.some(Boolean)) rows.push(row);
      row=[]; cell="";
    } else cell+=c;
  }
  if(quoted)throw Error("ไฟล์มีเครื่องหมายคำพูดที่ปิดไม่ครบ");
  row.push(cell.trim()); if(row.some(Boolean))rows.push(row);
  if(rows.length<2)throw Error("ไฟล์ต้องมีหัวคอลัมน์และรายการปิดอย่างน้อย 1 รายการ");
  const headers=rows.shift();
  if(rows.some(r=>r.length!==headers.length))throw Error("จำนวนช่องข้อมูลไม่ตรงกับหัวคอลัมน์ กรุณาตรวจ CSV");
  return {headers,rows};
}
function amount(value,label) {
  const s=value.replace(/\u2212/g,"-").trim();
  if(!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s) || !Number.isFinite(Number(s.replaceAll(",",""))))
    throw Error("ตรวจรูปแบบตัวเลข "+label+" ("+value+") ใช้จุดเป็นทศนิยม");
  return Number(s.replaceAll(",",""));
}
function timestamp(value,zone) {
  const match=/^(\d{4})[-./](\d{2})[-./](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?\s*(Z|UTC|GMT|[+-]\d\d:?\d\d)?$/i.exec(value);
  if(!match)throw Error("ตรวจรูปแบบวันเวลา "+value+" (รองรับปี-เดือน-วัน ชั่วโมง:นาที)");
  const [,y,m,d,h,min,sec="00",ms="",offset]=match;
  const day=y+"-"+m+"-"+d;
  const date=new Date(day+"T00:00:00Z");
  if(isNaN(date)||date.toISOString().slice(0,10)!==day||+h>23||+min>59||+sec>59)throw Error("วันเวลาไม่ถูกต้อง "+value);
  const tz=offset ? offset.replace(/utc|gmt|z/i,"Z") : zone===7?"+07:00":"Z";
  const result=Date.parse(day+"T"+h+":"+min+":"+sec+ms+tz);
  if(!Number.isFinite(result))throw Error("เขตเวลาไม่ถูกต้อง "+value);
  return result;
}
function readTrades(csv,map,config) {
  const mapped=Object.values(map).filter(i=>i>=0);
  if(required.some(k=>map[k]<0))throw Error("กรุณาจับคู่คอลัมน์ที่จำเป็นให้ครบ");
  if(new Set(mapped).size!==mapped.length)throw Error("มีคอลัมน์ที่ถูกเลือกซ้ำ");
  if(!["USD","USC"].includes(config.currency))throw Error("กรุณาเลือก USD หรือ USC ให้ตรงกับหน่วยเงินของไฟล์");
  const denom=config.currency==="USC"?100:1;
  for(const k of ["pnl",...(config.net?[]:["swap","commission","fee"])]){
    const unit=csv.headers[map[k]]?.match(/\b(USD|USC|EUR|EUC|GBP|GBC|THB|THC|JPY|JPC)\b/i)?.[1];
    if(unit && unit.toUpperCase()!==config.currency)throw Error("สกุลเงินของคอลัมน์ "+csv.headers[map[k]]+" ไม่ตรงกับหน่วยที่เลือก");
  }
  return csv.rows.map((row,index)=>{
    try{
      const get=k=>row[map[k]]??"";
      const id=get("id"),symbol=get("symbol").toUpperCase(),side=get("side").toUpperCase();
      if(!id||!symbol||!["SELL","BUY"].includes(side))throw Error("ต้องมีเลขรายการ สินทรัพย์ และฝั่ง Buy หรือ Sell");
      if(get("currency") && get("currency").toUpperCase()!==config.currency)throw Error("สกุลเงินในแถวไม่ตรงกับที่เลือก");
      const start=timestamp(get("start"),config.zone),end=timestamp(get("end"),config.zone);
      if(end<start)throw Error("เวลาออกอยู่ก่อนเวลาเข้า");
      const entry=amount(get("entry"),"ราคาเข้า"),exit=amount(get("exit"),"ราคาออก");
      const gross=amount(get("pnl").trim() || "0","กำไรขาดทุน");
      const costs=config.net?0:["commission","swap","fee"].reduce((n,k)=>n+(get(k)?amount(get(k),fields[k][0]):0),0);
      const volume=get("volume")?amount(get("volume"),"ปริมาณ"):null;
      return {id,symbol,side,start,end,entry,exit,volume,usd:(gross+costs)/denom};
    }catch(e){throw Error("รายการที่ "+(index+1)+" · "+e.message)}
  });
}
const tradeKey=t=>JSON.stringify([t.id,t.symbol,t.side,t.start,t.end,t.exit,t.volume]);
const thaiDay=t=>new Date(t+7*3600000).toISOString().slice(0,10);
const points=(t,unit)=>Number((((t.exit-t.entry)*(t.side==="BUY"?1:-1))/unit).toFixed(7));
// Missing volume in any fill or legacy summary makes the day's total unknown.
function addLots(total, volume) {
  return total == null || volume == null ? null : total + Math.abs(volume);
}

function summarize(trades,sizes) {
  const days=new Map();
  for(const t of trades){
    const key=thaiDay(t.end),d=days.get(key)??{key,count:0,lots:0,pts:0,win:0,loss:0,usd:0,wonUSD:0};
    const p=points(t,sizes[t.symbol]);
    d.lots=addLots(d.lots,t.volume);
    d.count++; d.pts+=p; d.win+=Math.max(0,p); d.loss+=Math.min(0,p); d.usd+=t.usd; d.wonUSD+=Math.max(0,t.usd); days.set(key,d);
  }
  return [...days.values()].sort((a,b)=>b.key.localeCompare(a.key));
}
