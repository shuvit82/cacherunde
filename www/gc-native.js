/* CacheRunde – geocaching.com-Zugriff in der Android-App (ab 0.14.0)
 *
 * Läuft nur in der App (Capacitor). Dort gehen Anfragen über CapacitorHttp an den
 * Browser-Beschränkungen vorbei und nutzen die Cookies des Logins, den der Nutzer
 * selbst im In-App-Browser durchführt. CacheRunde sieht oder speichert kein Passwort.
 *
 * Hinweis: Diese Zugriffe nutzen die normale Website von geocaching.com, nicht die
 * offizielle API, und sind laut Nutzungsbedingungen nicht vorgesehen. Daher sparsam:
 * Pausen zwischen Seitenabrufen, Ergebnis-Cache, harte Obergrenzen.
 */
(function(){
  "use strict";
  const cap=window.Capacitor;
  if(!(cap&&cap.isNativePlatform&&cap.isNativePlatform()))return;

  const GC="https://www.geocaching.com";
  const PAGE_SIZE=50;
  const PAGE_DELAY_MS=900;
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));

  // Capacitor-Kern (registerPlugin) nachladen. Die Datei legt der Android-Build in die App.
  const coreReady=new Promise(resolve=>{
    if(cap.registerPlugin)return resolve(true);
    const s=document.createElement("script");
    s.src="capacitor.js";
    s.onload=()=>resolve(!!(window.Capacitor&&window.Capacitor.registerPlugin));
    s.onerror=()=>resolve(false);
    document.head.appendChild(s);
  });

  // Ersatz, falls der Kern fehlt: Plugin direkt über die native Brücke ansprechen.
  function bridgePlugin(name){
    const c=window.Capacitor;
    if(!c||typeof c.nativePromise!=="function")return null;
    return {
      openWebView:o=>c.nativePromise(name,"openWebView",o),
      close:o=>c.nativePromise(name,"close",o||{}),
      removeAllListeners:()=>c.nativePromise(name,"removeAllListeners",{}),
      addListener:(eventName,cb)=>{
        const id=c.nativeCallback(name,"addListener",{eventName},cb);
        return Promise.resolve({remove:()=>c.nativePromise(name,"removeListener",{eventName,callbackId:id})});
      }
    };
  }

  const PLUGIN_NAMES=["InAppBrowser","CapgoInAppBrowser"];
  let lastPluginInfo="";

  async function browserPlugin(){
    const coreOk=await coreReady;
    const c=window.Capacitor||cap;
    const avail=n=>{try{return typeof c.isPluginAvailable==="function"?c.isPluginAvailable(n):null;}catch(e){return null;}};
    lastPluginInfo=`Kern ${coreOk?"geladen":"fehlt"}, Brücke ${typeof c.nativePromise==="function"?"ok":"fehlt"}, `+
      PLUGIN_NAMES.map(n=>`${n}: ${avail(n)}`).join(", ");
    const name=PLUGIN_NAMES.find(n=>avail(n)===true)||PLUGIN_NAMES[0];
    if(c.Plugins&&c.Plugins[name])return c.Plugins[name];
    if(typeof c.registerPlugin==="function"){
      try{return c.registerPlugin(name);}catch(e){}
    }
    return bridgePlugin(name);
  }

  async function getHtml(url){
    const r=await fetch(url,{headers:{"Accept":"text/html,application/xhtml+xml","Accept-Language":"en-US,en;q=0.8,de;q=0.6"}});
    const html=await r.text();
    return {status:r.status,html};
  }

  function nextData(html){
    const m=/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html||"");
    if(!m)return null;
    try{return JSON.parse(m[1]);}catch(e){return null;}
  }

  function looksLoggedOut(html){
    return /account\/signin|must first log in|erst einloggen|Sign In<\/a>|Anmelden<\/a>/i.test(html||"")&&!/Sign out|Abmelden/i.test(html||"");
  }

  /* ---------- Login ---------- */

  async function gcLogin(){
    const IAB=await browserPlugin();
    if(!IAB)return {ok:false,message:`In-App-Browser nicht verfügbar [0.21.2 · ${lastPluginInfo}]`};
    try{await IAB.removeAllListeners();}catch(e){}
    let closedByUs=false;
    try{
      await IAB.addListener("urlChangeEvent",async ev=>{
        const u=String(ev&&ev.url||"");
        // Nach erfolgreichem Login leitet geocaching.com von /account/signin weg.
        if(/geocaching\.com\//.test(u)&&!/\/account\/(signin|login|join|oauth)/i.test(u)&&!closedByUs){
          closedByUs=true;
          await sleep(800);
          try{await IAB.close();}catch(e){}
        }
      });
      await IAB.addListener("closeEvent",()=>{
        window.dispatchEvent(new CustomEvent("cr-gc-login-closed"));
      });
    }catch(e){}
    try{
      await IAB.openWebView({
        url:`${GC}/account/signin?returnUrl=${encodeURIComponent("/play")}`,
        title:"geocaching.com Anmeldung",
        toolbarType:"compact"
      });
    }catch(e){
      return {ok:false,message:`Anmeldefenster ließ sich nicht öffnen: ${e&&e.message||e} [0.21.2 · ${lastPluginInfo}]`};
    }
    return {ok:true,browser:"In-App-Browser"};
  }

  /* ---------- Statistik ---------- */

  function statsUrl(profileUrl){
    let u=String(profileUrl||"").replace(/#.*$/,"");
    if(!/[?&]tab=stats/i.test(u))u+=(u.includes("?")?"&":"?")+"tab=stats";
    return u;
  }

  function parseStats(html){
    const out={loginRequired:false,statsHidden:false,totalFinds:null,firstFind:null,yearly:[]};
    const doc=new DOMParser().parseFromString(html,"text/html");
    const block=doc.querySelector('[id$="StatsChronologyControl1_YearlyBreakdown"]');
    if(block){
      for(const tr of block.querySelectorAll("tr")){
        const td=tr.querySelectorAll("td");
        if(td.length<2)continue;
        const y=parseInt(td[0].textContent.trim(),10);
        const c=parseInt(td[1].textContent.replace(/\D/g,""),10);
        if(y>1999&&Number.isFinite(c))out.yearly.push({year:y,count:c});
      }
      out.yearly.sort((a,b)=>a.year-b.year);
    }
    out.details=[];
    for(const row of doc.querySelectorAll(".ProfileDataRow, dl > div")){
      const dt=row.querySelector("dt"),dd=row.querySelector("dd");
      if(!dt||!dd)continue;
      const label=dt.textContent.replace(/\s+/g," ").trim();
      const value=dd.textContent.replace(/\s+/g," ").trim();
      if(label&&value&&!out.details.some(d=>d.label===label))out.details.push({label,value});
    }
    const basicPs=[...doc.querySelectorAll("#BasicFinds p")].map(p=>p.textContent.replace(/\s+/g," ").trim()).filter(Boolean);
    if(basicPs[1])out.habit=basicPs[1];
    const strong=doc.querySelectorAll("#BasicFinds strong");
    if(strong[0])out.totalFinds=parseInt(strong[0].textContent.replace(/\D/g,""),10)||null;
    if(strong[1])out.firstFind=strong[1].textContent.trim();
    if(!out.yearly.length){
      if(looksLoggedOut(html))out.loginRequired=true;
      else out.statsHidden=true;
    }
    return out;
  }

  const STATS_KEY="cacherunde-gcstats-cache";
  async function gcStats(profileUrl,force){
    if(!profileUrl)return {available:false,yearly:[],message:"Keine Geocaching-Profil-URL hinterlegt."};
    const url=statsUrl(profileUrl);
    try{
      const c=JSON.parse(localStorage.getItem(STATS_KEY)||"null");
      const ageH=c?(Date.now()-c.savedAt)/3600000:Infinity;
      if(!force&&c&&c.url===url&&ageH<12&&c.yearly&&c.yearly.length){
        return {...c,available:true,cached:true,cacheAgeHours:Math.floor(ageH),message:`Zwischengespeichert vor ${Math.floor(ageH)} Std.`};
      }
    }catch(e){}
    try{
      const {html}=await getHtml(url);
      const p=parseStats(html);
      if(p.yearly.length){
        const save={url,totalFinds:p.totalFinds,firstFind:p.firstFind,yearly:p.yearly,details:p.details||[],habit:p.habit||null,savedAt:Date.now()};
        try{localStorage.setItem(STATS_KEY,JSON.stringify(save));}catch(e){}
        return {...p,available:true,cached:false,message:"Live von geocaching.com abgerufen."};
      }
      return {...p,available:false,message:p.loginRequired?"Nicht bei geocaching.com angemeldet. Bitte „Bei geocaching.com anmelden“ nutzen.":"Profil geladen, aber keine Jahrestabelle gefunden."};
    }catch(e){
      return {available:false,yearly:[],message:e.message||String(e)};
    }
  }

  /* ---------- Cache-Suche ---------- */

  function simplify(r){
    return {
      code:r.code,id:r.id,name:r.name,
      type:r.geocacheType,container:r.containerType,
      difficulty:r.difficulty,terrain:r.terrain,
      premiumOnly:!!r.premiumOnly,status:r.cacheStatus,
      lat:r.postedCoordinates&&r.postedCoordinates.latitude,
      lon:r.postedCoordinates&&r.postedCoordinates.longitude,
      corrected:r.userCorrectedCoordinates?{lat:r.userCorrectedCoordinates.latitude,lon:r.userCorrectedCoordinates.longitude}:null,
      found:!!r.userFound,dnf:!!r.userDidNotFind,
      favorites:r.favoritePoints||0,
      lastFound:r.lastFoundDate||null,placed:r.placedDate||null,
      owner:r.owner&&r.owner.username||"",
      trackables:r.trackableCount||0,
      attributes:(r.attributes||[]).filter(a=>a.isApplicable).map(a=>a.id)
    };
  }

  // "N 50° 07.380' E 008° 44.100'"
  function coordText(lat,lon){
    const f=(v,pos,neg,w)=>{const h=v<0?neg:pos;v=Math.abs(v);const d=Math.floor(v);const m=(v-d)*60;return `${h} ${d}° ${m.toFixed(3).padStart(6,"0")}'`;};
    return `${f(lat,"N","S",2)} ${f(lon,"E","W",3)}`;
  }

  async function gcSearch(q){
    const lat=parseFloat(q.get("lat")),lon=parseFloat(q.get("lon"));
    if(!Number.isFinite(lat)||!Number.isFinite(lon))return {ok:false,message:"Kein Suchmittelpunkt."};
    const radius=Math.max(1,Math.min(50,parseFloat(q.get("radius"))||10));
    const hideFound=q.get("hideFound")!=="0";
    const max=Math.max(50,Math.min(2000,parseInt(q.get("max"),10)||1000));
    const results=[];
    let total=null,user=null,isBasic=null,skip=0,pages=0;
    while(results.length<max){
      // ot=coords + st: Suchpunkt ausdrücklich als Bezugspunkt (wie die Koordinatensuche der Website).
      // Ohne das bezieht geocaching.com "nach Entfernung" auf die Heimkoordinaten des Kontos.
      const url=`${GC}/play/results?st=${encodeURIComponent(coordText(lat,lon))}&lat=${lat.toFixed(6)}&lng=${lon.toFixed(6)}&ot=coords&r=${radius}&sort=distance&asc=true&skip=${skip}${hideFound?"&hf=1":""}`;
      const {status,html}=await getHtml(url);
      const nd=nextData(html);
      const pp=nd&&nd.props&&nd.props.pageProps;
      if(!pp||!pp.gcUser){
        if(pages===0)return {ok:false,loginRequired:true,message:"Nicht bei geocaching.com angemeldet."};
        break;
      }
      if(!pp.searchResults){
        if(pages===0)return {ok:false,message:`Unerwartete Antwort von geocaching.com (HTTP ${status}).`};
        break;
      }
      user=pp.gcUser.username;isBasic=!!pp.isBasic;
      total=pp.searchResults.total;
      const batch=pp.searchResults.results||[];
      results.push(...batch.map(simplify));
      pages++;
      window.dispatchEvent(new CustomEvent("cr-gc-search-progress",{detail:{loaded:results.length,total}}));
      if(batch.length<PAGE_SIZE||results.length>=total)break;
      skip+=PAGE_SIZE;
      await sleep(PAGE_DELAY_MS);
    }
    return {ok:true,user,isBasic,total,pages,truncated:total!=null&&results.length<total,results:results.slice(0,max)};
  }

  // Eigenes Profil aus der angemeldeten Sitzung lesen (Name, Profil-GUID, Funde)
  async function gcWhoAmI(){
    try{
      const {status,html}=await getHtml(`${GC}/play/search`);
      const m=/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
      const u=m?JSON.parse(m[1])?.props?.pageProps?.gcUser:null;
      if(!u||!u.username)return {ok:false,loggedIn:false,message:`Nicht bei geocaching.com angemeldet (HTTP ${status}).`};
      return {ok:true,loggedIn:true,username:u.username,publicGuid:u.publicGuid||null,findCount:u.findCount??null,isPremium:!!u.isPremium};
    }catch(e){return {ok:false,message:e.message||String(e)};}
  }

  async function gcProfileName(profileUrl){
    try{
      const {html}=await getHtml(String(profileUrl||"").replace(/#.*$/,""));
      const m=/Statistics for User:\s*([^<"]+)|Statistiken von\s*([^<"]+)/i.exec(html);
      const name=m?(m[1]||m[2]).trim():null;
      return name?{name}:{message:"Name nicht gefunden"};
    }catch(e){return {message:e.message};}
  }

  /* ---------- Entwürfe (Field Notes) hochladen ---------- */

  function utf16le(str){
    const out=new Uint8Array(2+str.length*2);
    out[0]=0xFF;out[1]=0xFE;
    for(let i=0;i<str.length;i++){const c=str.charCodeAt(i);out[2+2*i]=c&255;out[3+2*i]=c>>8;}
    return out;
  }

  async function gcUploadDrafts(text){
    if(!text||!text.trim())return {ok:false,message:"Keine Logs."};
    const file=new File([utf16le(text)],"geocache_visits.txt",{type:"text/plain"});
    const fd=new FormData();
    fd.append("file-0",file);
    let r,body="";
    try{
      r=await fetch(`${GC}/api/proxy/web/v1/LogDrafts/upload`,{
        method:"POST",
        headers:{"Accept":"application/json, text/javascript, */*; q=0.01","X-Requested-With":"XMLHttpRequest"},
        body:fd
      });
      body=await r.text();
    }catch(e){
      return {ok:false,message:"Netzwerkfehler: "+(e.message||e)};
    }
    if(r.status===401||r.status===403||/account\/signin/i.test(body)&&!/^\s*[\[{]/.test(body)){
      return {ok:false,loginRequired:true,message:"Nicht bei geocaching.com angemeldet."};
    }
    if(!r.ok){
      return {ok:false,message:`geocaching.com meldet HTTP ${r.status}: ${body.slice(0,200)}`};
    }
    let data=null,summary="";
    try{data=JSON.parse(body);}catch(e){}
    if(data&&typeof data==="object"){
      const n=["successCount","SuccessCount","uploadedCount","count","Count"].map(k=>data[k]).find(v=>typeof v==="number");
      if(typeof n==="number")summary=`geocaching.com bestätigt ${n}.`;
      const err=data.errorMessage||data.ErrorMessage||data.message||data.Message;
      if(data.success===false||data.Success===false)return {ok:false,message:err||"geocaching.com hat den Upload abgelehnt.",response:data};
    }
    return {ok:true,status:r.status,summary,response:data??body.slice(0,300)};
  }

  /* ---------- Seite von geocaching.com im In-App-Browser zeigen ---------- */

  async function gcOpenPage(url,title){
    const IAB=await browserPlugin();
    if(!IAB)throw new Error("In-App-Browser nicht verfügbar");
    try{await IAB.removeAllListeners();}catch(e){}
    await IAB.openWebView({url,title:title||"geocaching.com",toolbarType:"compact"});
    return {ok:true};
  }

  /* ---------- Cacherstats-Ranglisten ---------- */

  const CS="https://www.cacherstats.com/cgi-bin/";
  const CS_CACHE="cacherunde-cacherstats-cache";

  function csChallenge(html){
    return !html||/please wait while your request is being verified|checking your browser|challenge-platform|cf-chl|enable javascript and cookies/i.test(html);
  }
  // Rangliste direkt abfragen: RankingList.pl nimmt die Suche als POST an
  // (Lang, Loc, MA, RPP und CACHER=<Name>) und liefert die Seite mit dem Cacher darin.
  // Die Namenssuche von Cacherstats trifft nur die exakte Schreibweise. Klappt sie nicht,
  // wird um die Fundzahl herum gesucht (500 Zeilen) und dort ohne Groß/klein bzw. per Profil-GUID verglichen.
  async function csLookup(loc,user,guid,finds){
    const hit=await csQuery(loc,{RPP:"50",CACHER:user},user,guid);
    if(hit.rank||hit.blocked||!finds)return hit;
    // Liste ist absteigend nach Funden sortiert; Cacherstats hinkt eher hinterher → ab der aktuellen Fundzahl abwärts, bis zu 2 Seiten
    let alt=await csQuery(loc,{RPP:"500",CACHES:String(Math.max(200,finds+2))},user,guid);
    if(!alt.rank&&!alt.blocked&&alt.lastRow)alt=await csQuery(loc,{RPP:"500",ROW:String(alt.lastRow+1)},user,guid);
    return alt.rank?{...alt,viaFinds:true}:{...hit,status2:alt.status};
  }
  async function csQuery(loc,params,user,guid){
    const body=new URLSearchParams({Lang:"EN",Loc:loc,MA:"1",...params}).toString();
    const r=await fetch(`${CS}RankingList.pl`,{method:"POST",
      headers:{"Content-Type":"application/x-www-form-urlencoded","Accept":"text/html"},body});
    const html=await r.text();
    if(csChallenge(html))return {blocked:true};
    const doc=new DOMParser().parseFromString(html,"text/html");
    const updated=(/Updated:\s*([A-Za-z]{3}\s+\d{1,2},\s*\d{4})/.exec(doc.body?doc.body.textContent:"")||[])[1]||null;
    const lower=user.toLowerCase();
    let lastRow=0;
    for(const tr of doc.querySelectorAll("tr")){
      const cells=[...tr.cells].map(c=>c.textContent.trim());
      if(cells.length<4||!/^\d+$/.test(cells[0]))continue;
      lastRow=+cells[0];
      const a=tr.querySelector("a[href*='guid=']");
      const byGuid=guid&&a&&a.getAttribute("href").toLowerCase().includes(guid.toLowerCase());
      if(!byGuid&&cells[3].toLowerCase()!==lower)continue;
      return {rank:+cells[1],row:+cells[0],finds:/^\d+$/.test(cells[2])?+cells[2]:null,name:cells[3],updated};
    }
    return {status:r.status,updated,lastRow};
  }

  const CS_MONTHS={Jan:"01",Feb:"02",Mar:"03",Apr:"04",May:"05",Jun:"06",Jul:"07",Aug:"08",Sep:"09",Oct:"10",Nov:"11",Dec:"12"};
  function csDate(s){
    const m=/([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})/.exec(s||"");
    return m&&CS_MONTHS[m[1]]?`${m[2].padStart(2,"0")}.${CS_MONTHS[m[1]]}.${m[3]}`:(s||null);
  }

  async function cacherstats(q){
    const user=String(q.get("user")||"").trim();
    if(!user)return {matched:false,message:"Kein Cacherstats-Benutzername hinterlegt."};
    const force=q.get("force")==="1";
    try{
      const c=JSON.parse(localStorage.getItem(CS_CACHE)||"null");
      const ageHours=c?(Date.now()-c.savedAt)/3600000:Infinity;
      if(!force&&c&&c.user===user&&ageHours<12)return {...c,matched:true,cached:true,sourceMethod:"Zwischenspeicher"};
    }catch(e){}
    const guidM=/[?&]guid=([0-9a-f-]{36})/i.exec(q.get("profileUrl")||"");
    const guid=guidM?guidM[1]:null;
    const finds=parseInt(q.get("finds")||"",10)||null;
    const res={},debug=[];
    for(const [loc,key] of [["World","worldRank"],["Germany","germanyRank"]]){
      try{
        const r=await csLookup(loc,user,guid,finds);
        if(r.blocked)return {matched:false,blocked:true,message:"Cacherstats verlangt eine Browser-Prüfung."};
        if(r.rank){res[key]=r.rank;res.finds=res.finds||r.finds;res.name=res.name||r.name;if(r.viaFinds)debug.push(`${loc}: über Fundzahl gefunden`);}
        else debug.push(`${loc}: kein Treffer (HTTP ${r.status||"?"})`);
        res.updated=res.updated||r.updated;
      }catch(e){debug.push(`${loc}: `+(e.message||e));}
    }
    if(!res.worldRank&&!res.germanyRank)
      return {matched:false,blocked:false,message:`„${user}“ nicht bei Cacherstats gefunden.`,debug:debug.join(" | ")};
    const out={name:res.name||user,user,worldRank:res.worldRank||null,germanyRank:res.germanyRank||null,
      finds:res.finds||null,updated:csDate(res.updated)||new Date().toLocaleDateString("de-DE"),savedAt:Date.now()};
    try{localStorage.setItem(CS_CACHE,JSON.stringify(out));}catch(e){}
    return {...out,matched:true,cached:false,sourceMethod:"RankingList.pl",debug:debug.join(" | ")||undefined};
  }

  /* ---------- Adventure Labs über Lab2Gpx (api.lab2gpx.gcutils.de) ----------
     Lab2Gpx fragt die Lab-Schnittstelle von Geocaching HQ mit eigenem Schlüssel ab und liefert GPX.
     Schonend: eine Anfrage pro Suche, Ergebnis 6 Stunden zwischengespeichert. */
  const LAB_CACHE_KEY="cacherunde-lab2gpx-cache";
  function labCacheGet(key){
    try{const c=JSON.parse(localStorage.getItem(LAB_CACHE_KEY)||"{}");const e=c[key];
      if(e&&Date.now()-e.at<6*3600*1000)return e.labs;}catch(e){}
    return null;
  }
  function labCachePut(key,labs){
    try{const c=JSON.parse(localStorage.getItem(LAB_CACHE_KEY)||"{}");c[key]={at:Date.now(),labs};
      for(const k of Object.keys(c))if(Date.now()-c[k].at>6*3600*1000)delete c[k];
      localStorage.setItem(LAB_CACHE_KEY,JSON.stringify(c));}catch(e){}
  }
  function parseLabGpx(xml){
    const doc=new DOMParser().parseFromString(xml,"application/xml");
    if(doc.querySelector("parsererror"))throw new Error("Lab2Gpx-Antwort ist kein gültiges GPX.");
    const out=[];
    for(const w of doc.getElementsByTagName("wpt")){
      const t=tag=>{const el=w.getElementsByTagNameNS("*",tag)[0];return el?el.textContent.trim():"";};
      const sym=t("sym");
      if(/found/i.test(sym))continue;
      const code=t("name");
      const full=t("name")&&w.getElementsByTagNameNS("http://www.groundspeak.com/cache/1/0/1","name")[0]?.textContent.trim()||"";
      // Titel "Adventure : S3 Station"
      const m=/^(?:\[L\]\s*)?(.*?)\s*:\s*S(\d+)\s*(.*)$/.exec(full)||[];
      out.push({
        id:code,code,
        name:(m[3]||t("desc")||full||code).trim(),
        adventure:(m[1]||t("urlname").replace(/^S\d+\s*/,"")||"").trim(),
        stage:m[2]?+m[2]:null,
        linear:/^\[L\]/.test(full),
        lat:+w.getAttribute("lat"),lon:+w.getAttribute("lon"),
        url:t("url"),owner:w.getElementsByTagNameNS("http://www.groundspeak.com/cache/1/0/1","owner")[0]?.textContent.trim()||""
      });
    }
    return out.filter(l=>Number.isFinite(l.lat)&&Number.isFinite(l.lon));
  }
  async function lab2gpx(q){
    const lat=+q.get("lat"),lon=+q.get("lon"),radius=Math.min(50,Math.max(0.5,+q.get("radius")||10));
    const guid=(q.get("guid")||"").trim()||null;
    const key=`${lat.toFixed(3)},${lon.toFixed(3)},${radius},${guid||"-"}`;
    if(q.get("force")!=="1"){const hit=labCacheGet(key);if(hit)return {labs:hit,cached:true};}
    const settings={
      version:1,locale:"de",radius,coordinates:{lat,lon},limit:300,
      cacheType:"Lab Cache",linear:"first",prefix:"LC",stageSeparator:true,customCodeTemplate:null,
      userGuid:guid,completionStatuses:guid?["1","2"]:["0","1","2"],
      includeQuestion:false,includeWaypointDescription:false,includeCacheDescription:false,
      excludeOwner:null,excludeNames:null,excludeUuids:null,
      quirksL4Ctype:false,quirksBomForCsv:false,outputFormat:"gpx"
    };
    const r=await fetch("https://api.lab2gpx.gcutils.de/download",{method:"POST",
      headers:{"Content-Type":"application/json","Accept":"application/gpx+xml, application/json",
        "User-Agent":"CacheRunde (Android-App; private Nutzung; +https://github.com/shuvit82/cacherunde)"},
      body:JSON.stringify(settings)});
    const txt=await r.text();
    if(/^\s*\{/.test(txt)){
      let msg=`Lab2Gpx: HTTP ${r.status}`;
      try{const j=JSON.parse(txt);msg=`Lab2Gpx: ${j.error||j.message||msg}${j.errors?" "+JSON.stringify(j.errors):""}`;}catch(e){}
      throw new Error(msg);
    }
    if(!r.ok)throw new Error(`Lab2Gpx: HTTP ${r.status}`);
    const labs=parseLabGpx(txt);
    labCachePut(key,labs);
    return {labs,cached:false};
  }

  window.CR_NATIVE={gcLogin,gcWhoAmI,gcStats,gcSearch,gcProfileName,gcUploadDrafts,gcOpenPage,cacherstats,lab2gpx};
})();
