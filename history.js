"use strict";
const DAY_MS=86400000;

function historyLimits(today){
  const midnight=Date.parse(today+"T00:00:00Z");
  const cutoff=new Date(midnight);
  const day=cutoff.getUTCDate();
  cutoff.setUTCDate(1);
  cutoff.setUTCMonth(cutoff.getUTCMonth()-1);
  const lastDay=new Date(Date.UTC(cutoff.getUTCFullYear(),cutoff.getUTCMonth()+1,0)).getUTCDate();
  cutoff.setUTCDate(Math.min(day,lastDay)+1);
  return {detail:new Date(midnight-6*DAY_MS).toISOString().slice(0,10),month:cutoff.toISOString().slice(0,10)};
}

// Keep a compact signature for overlapping historical exports, without storing tickets, times or prices.
function orderSignature(trade){
  let hash=14695981039346656037n;
  const key=tradeKey(trade);
  for(let i=0;i<key.length;i++)hash=BigInt.asUintN(64,(hash^BigInt(key.charCodeAt(i)))*1099511628211n);
  return hash.toString(36).padStart(13,"0");
}

function archiveDay(archive,date,rows,keepStats){
  const previous=archive[date];
  const signatures=new Set(previous?.ids.match(/.{13}/g)??[]);
  const batch=rows.map(t=>[orderSignature(t),t]);
  const known=batch.reduce((n,[id])=>n+Number(signatures.has(id)),0);
  // A full-day re-export can also correct amounts after the original fills expire.
  const rebuild=known===signatures.size;
  const bucket=rebuild?{usd:0,ids:"",wins:0,gains:0}:previous;
  const totals=new Map(keepStats&&!rebuild?bucket.totals:[]);
  for(const [id,t] of batch){
    if(!rebuild&&signatures.has(id))continue;
    signatures.add(id);bucket.usd+=t.usd;
    // Older archives may only have net P&L until the full day is imported again.
    if(bucket.wins!=null){
      if(t.usd>0)bucket.wins++;
      bucket.gains+=Math.max(0,t.usd);
    }
    if(keepStats){
      const s=totals.get(t.symbol)??{count:0,lots:0,up:0,down:0,usd:0,wonUSD:0};
      const move=(t.exit-t.entry)*(t.side==="BUY"?1:-1);
      s.lots=addLots(s.lots,t.volume);
      s.count++;s.up+=Math.max(0,move);s.down+=Math.min(0,move);
      s.usd+=t.usd;s.wonUSD+=Math.max(0,t.usd);totals.set(t.symbol,s);
    }
  }
  if(keepStats)bucket.totals=[...totals];
  if(bucket.wins!=null)bucket.count=signatures.size;
  bucket.ids=[...signatures].join("");archive[date]=bucket;
  return rows.length-known;
}

function mergeHistory(data,incoming,today){
  const {detail,month}=historyLimits(today);
  const recent=new Map(data.trades.map(t=>[tradeKey(t),t]));
  const seen=new Set();
  let added=0;
  for(const t of incoming){
    const id=tradeKey(t);
    if(seen.has(id))throw Error("พบรายการซ้ำในไฟล์ กรุณาตรวจเลขดีลหรือแถวที่ซ้ำ");
    seen.add(id);
    if(!recent.has(id)&&thaiDay(t.end)>=detail)added++;
    recent.set(id,t);
  }
  const archive=structuredClone(data.archive??{});
  const trades=[],groups=new Map();
  for(const t of recent.values()){
    const date=thaiDay(t.end);
    if(date>=detail){trades.push(t);continue;}
    if(!groups.has(date))groups.set(date,[]);
    groups.get(date).push(t);
  }
  for(const [date,rows] of groups)added+=archiveDay(archive,date,rows,date>=month);
  for(const [date,bucket] of Object.entries(archive))if(date<month)delete bucket.totals;
  return {next:{...data,trades,archive,compactedOn:today},added};
}

function historyDays(data,trades,filter){
  const days=summarize(trades,data.sizes);
  for(const [key,bucket] of Object.entries(data.archive)){
    if(!bucket.totals)continue;
    const day={key,count:0,lots:0,win:0,loss:0,pts:0,usd:0,wonUSD:0};
    for(const [symbol,s] of bucket.totals){
      if(filter&&symbol!==filter)continue;
      day.lots=addLots(day.lots,s.lots);
      day.count+=s.count;day.win+=s.up/data.sizes[symbol];day.loss+=s.down/data.sizes[symbol];
      day.usd+=s.usd;day.wonUSD+=s.wonUSD;
    }
    day.pts=day.win+day.loss;
    if(day.count)days.push(day);
  }
  return days.sort((a,b)=>b.key.localeCompare(a.key));
}
