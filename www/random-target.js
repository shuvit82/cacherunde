/* CacheRunde – Zufallsziel (seit 0.25.0)
   Würfelt einen Ort im Umkreis bzw. innerhalb einer maximalen Autofahrt, prüft ihn kurz bei
   geocaching.com (ungefundene Caches, Anteil schon gefundener) und sucht dort Runden.
   Ohne Treffer wird neu gewürfelt (höchstens 5 Versuche). Nutzt Funktionen aus app.js. */
(function(){
  "use strict";
  const HISTORY_KEY="cacherunde-random-history";
  const MAX_ATTEMPTS=5, CANDIDATES=6, PROBES=3, PROBE_RADIUS_KM=3;
  const $=s=>document.querySelector(s);
  let busy=false;

  function history(){try{return JSON.parse(localStorage.getItem(HISTORY_KEY)||"[]");}catch(e){return [];}}
  function remember(p){
    const h=[{lat:p.lat,lon:p.lon,name:p.name,at:Date.now()},...history()].slice(0,15);
    try{localStorage.setItem(HISTORY_KEY,JSON.stringify(h));}catch(e){}
  }
  function km(a,b){return haversine(a,b);}
  function status(t){const el=$("#randomStatus");if(el)el.textContent=t||"";}

  // Gleichmäßig über die Fläche eines Kreisrings verteilt
  function randomPoint(home,minKm,maxKm){
    const r=Math.sqrt(Math.random()*(maxKm*maxKm-minKm*minKm)+minKm*minKm);
    const a=Math.random()*2*Math.PI;
    const dLat=r/111.32*Math.cos(a), dLon=r/(111.32*Math.cos(home.lat*Math.PI/180))*Math.sin(a);
    return {lat:home.lat+dLat,lon:home.lon+dLon,crowKm:r};
  }

  async function driveFilter(home,cands,maxMin){
    const coords=[home,...cands].map(p=>`${p.lon.toFixed(5)},${p.lat.toFixed(5)}`).join(";");
    const r=await fetch(`/api/car-table?coords=${encodeURIComponent(coords)}`,{cache:"no-store"});
    if(!r.ok)throw new Error(`Autorouting HTTP ${r.status}`);
    const d=await r.json();
    const row=d.durations?.[0]||[];
    return cands.map((c,i)=>({...c,driveMin:row[i+1]!=null?row[i+1]/60:null}))
      .filter(c=>c.driveMin!=null&&c.driveMin<=maxMin);
  }

  // Eine Anfrage pro Kandidat (schont geocaching.com): die 50 nächsten Caches inkl. gefundener,
  // daraus Anteil schon gefundener; ungefundene im 3-km-Umkreis hochgerechnet über die Gesamtzahl.
  async function probe(p){
    const d=await (await fetch(`/api/gc-search?lat=${p.lat}&lon=${p.lon}&radius=${PROBE_RADIUS_KM}&max=50&hideFound=0`,{cache:"no-store"})).json();
    if(!d.ok)throw new Error(d.message||"geocaching.com nicht erreichbar");
    const list=(d.results||[]).filter(r=>r.status===0);
    const total=d.total||0;
    if(total>0&&!list.length&&!(d.results||[]).length)throw new Error("geocaching.com liefert gerade keine Ergebnisse (zu viele Anfragen?). Bitte ein paar Minuten warten.");
    const found=list.filter(r=>r.found).length;
    const share=list.length?found/list.length:0;
    const unfound=Math.round(total*(1-share));
    return {...p,unfound,total,foundShare:share};
  }

  function pickWeighted(list,fewFound){
    const w=list.map(c=>c.unfound*(fewFound?Math.pow(1-c.foundShare,2):1));
    const sum=w.reduce((a,b)=>a+b,0);
    if(sum<=0)return null;
    let x=Math.random()*sum;
    for(let i=0;i<list.length;i++){x-=w[i];if(x<=0)return list[i];}
    return list[list.length-1];
  }

  async function roll(){
    if(busy)return;
    if(!isNativeApp()){showToast("Das Zufallsziel braucht die Android-App (Caches von geocaching.com).","warn",5000);return;}
    const center=planningCenter();
    if(!center){showToast("Bitte zuerst einen Ausgangspunkt wählen oder den Standort verwenden.","error",5000);return;}
    // Ausgangspunkt merken: erneutes Würfeln startet wieder von zu Hause, nicht vom letzten Zufallsziel
    if(state.lastRandomTarget&&km(center,state.lastRandomTarget)<0.1&&state.randomHome)center.lat=state.randomHome.lat,center.lon=state.randomHome.lon;
    const home={lat:center.lat,lon:center.lon,label:state.randomHome&&km(center,state.randomHome)<0.1?state.randomHome.label:($("#placeStatus")?.textContent||"").replace(/^Suchort:\s*/,"")||"Ausgangspunkt"};
    state.randomHome=home;

    const mode=$("#randomMode")?.value||"radius";
    const val=Math.max(5,+($("#randomValue")?.value||40));
    const minKm=Math.max(0,+($("#randomMin")?.value||0));
    // Autofahrt: Luftlinie ≈ 55 km/h Fahrt; wird bei leeren Runden schrittweise verkleinert
    let maxKm=mode==="drive"?Math.max(minKm+3,val/60*55):Math.max(minKm+3,val);
    let emptyRounds=0;
    const fewFound=$("#randomFewFound")?.checked!==false;
    const minUnfound=Math.max(4,(getOpts(true).minCaches||0)+1);
    const tried=[];
    const recent=history().filter(h=>Date.now()-h.at<30*24*3600*1000);
    busy=true;$("#randomGo")&&($("#randomGo").disabled=true);
    try{
      for(let attempt=1;attempt<=MAX_ATTEMPTS;attempt++){
        setProgress(5+attempt*3,`Versuch ${attempt}/${MAX_ATTEMPTS}: würfle Orte …`,"Zufallsziel");
        let cands=[];
        const want=mode==="drive"?CANDIDATES*2:CANDIDATES;
        for(let i=0;i<want*4&&cands.length<want;i++){
          const p=randomPoint(home,minKm,maxKm);
          if(tried.some(t=>km(t,p)<4))continue;
          if(recent.some(h=>km(h,p)<3))continue;
          cands.push(p);
        }
        if(mode==="drive"){
          setProgress(10+attempt*3,`Versuch ${attempt}: prüfe Fahrzeiten …`,"Zufallsziel");
          cands=await driveFilter(home,cands,val);
        }
        cands=cands.slice(0,PROBES);
        if(!cands.length){
          // Leere Runde zählt nicht als Versuch (höchstens 6-mal), Umkreis etwas verkleinern
          if(++emptyRounds<=6){
            maxKm=Math.max(minKm+3,maxKm*0.82);
            status(`Kein Ort innerhalb von ${val} min erreichbar gewürfelt – würfle näher (bis ${maxKm.toFixed(0)} km Luftlinie) …`);
            attempt--;await new Promise(r=>setTimeout(r,400));continue;
          }
          status(`Versuch ${attempt}: kein erreichbarer Ort gewürfelt – neuer Versuch.`);continue;
        }
        const probed=[];
        for(const c of cands){
          setProgress(15+attempt*3,`Versuch ${attempt}: schaue bei geocaching.com, was es dort gibt …`,"Zufallsziel");
          try{probed.push(await probe(c));}catch(e){status("Prüfung fehlgeschlagen: "+(e.message||e));}
          await new Promise(r=>setTimeout(r,1500));
        }
        const viable=probed.filter(c=>c.unfound>=minUnfound);
        const pick=pickWeighted(viable,fewFound);
        cands.forEach(c=>tried.push(c));
        if(!pick){status(`Versuch ${attempt}: zu wenig ungefundene Caches an ${cands.length} Orten – würfle neu …`);continue;}

        const name=await reversePlaceName(pick.lat,pick.lon);
        const extra=pick.driveMin!=null?` · ${Math.round(pick.driveMin)} min Fahrt`:` · ${pick.crowKm.toFixed(0)} km`;
        status(`Versuch ${attempt}: ${name}${extra} – ${pick.unfound} ungefundene Caches im Umkreis von ${PROBE_RADIUS_KM} km${fewFound&&pick.total?` (${Math.round(pick.foundShare*100)} % schon gefunden)`:""}. Suche Runden …`);
        setOrigin(pick.lat,pick.lon,`Zufall: ${name}${extra}`,true);
        state.lastRandomTarget={lat:pick.lat,lon:pick.lon};
        const loadOnce=async()=>{
          state.randomLoadMax=300;state.lastGcLoad=null;
          try{await loadCachesFromGeocaching();}
          finally{state.randomLoadMax=null;}
          return state.lastGcLoad;
        };
        let ld=await loadOnce();
        if(ld&&ld.ok&&!ld.count){
          // Kurz zuvor gab es dort Caches → vermutlich gebremst: 20 s warten, einmal neu laden
          status(`${name}: geocaching.com lieferte nichts (${ld.diag||"?"}). Warte 20 s und versuche es erneut …`);
          setProgress(50,"Warte 20 s auf geocaching.com …","Zufallsziel");
          await new Promise(r=>setTimeout(r,20000));
          ld=await loadOnce();
        }
        if(!ld||!ld.ok||km(ld.center,pick)>0.2)throw new Error(`Caches am Zielort konnten nicht geladen werden${ld?.error?": "+ld.error.replace(/\.$/,""):""}. Abbruch, damit keine falschen Runden entstehen.`);
        if(!ld.count)throw new Error(`Von geocaching.com sind am Zielort keine Caches angekommen (Kurzprüfung vorher: ${pick.total} Caches im 3-km-Umkreis). Diagnose: ${ld.diag||"keine"}. Abbruch, um nicht nur Lab-Runden zu zeigen.`);
        await search(true,"#randomResults");
        if(state.routes?.length){
          remember({...pick,name});
          status(`🎲 ${name}${extra}: ${state.routes.length} Runde(n) gefunden. Nicht dein Ding? Einfach nochmal würfeln.`);
          showToast(`Zufallsziel: ${name}${extra}`,"success",5000);
          return;
        }
        status(`Versuch ${attempt}: In ${name} keine passende Runde – würfle neu …`);
      }
      status(`Nach ${MAX_ATTEMPTS} Versuchen kein Ziel mit passender Runde gefunden. Größeren Umkreis, kleineren Mindestabstand oder lockerere Filter versuchen.`);
      failProgress("Kein Zufallsziel gefunden.");
    }catch(e){
      status("Zufallsziel fehlgeschlagen: "+(e.message||e));
      failProgress("Zufallsziel fehlgeschlagen.");
    }finally{
      busy=false;$("#randomGo")&&($("#randomGo").disabled=false);
    }
  }

  function initUi(){
    const mode=$("#randomMode"),val=$("#randomValue"),lab=$("#randomValueLabel");
    try{
      const s=JSON.parse(localStorage.getItem("cacherunde-random-settings")||"{}");
      if(s.mode&&mode)mode.value=s.mode;
      if(s.value&&val)val.value=s.value;
      if(s.min!=null&&$("#randomMin"))$("#randomMin").value=s.min;
      if(s.fewFound!=null&&$("#randomFewFound"))$("#randomFewFound").checked=s.fewFound;
    }catch(e){}
    const sync=()=>{if(lab)lab.textContent=mode?.value==="drive"?"Max. Fahrzeit in Minuten":"Umkreis in km";};
    const save=()=>{try{localStorage.setItem("cacherunde-random-settings",JSON.stringify({mode:mode?.value,value:val?.value,min:$("#randomMin")?.value,fewFound:$("#randomFewFound")?.checked}));}catch(e){}};
    mode&&mode.addEventListener("change",()=>{
      if(val)val.value=mode.value==="drive"?30:40;
      sync();save();
    });
    ["#randomValue","#randomMin","#randomFewFound"].forEach(id=>$(id)?.addEventListener("change",save));
    sync();
    $("#randomGo")?.addEventListener("click",roll);
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",initUi);else initUi();
  window.CR_RANDOM={roll};
})();
