/* CacheRunde – eigene Kartensymbole für Cachetypen (eigene Entwürfe, seit 0.24.0)
   Farben folgen grob der üblichen Geocaching-Konvention, Formen und Zeichen sind eigenständig. */
(function(){
  "use strict";
  const KINDS={
    traditional:{label:"Traditional",color:"#2e7d32",glyph:'<rect x="8" y="11" width="12" height="9" rx="1.6" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M8 14.6H20" stroke="#fff" stroke-width="1.9"/><rect x="12.8" y="13.2" width="2.4" height="3.2" rx=".6" fill="#fff"/>'},
    multi:{label:"Multi",color:"#ef6c00",glyph:'<path d="M8.5 18.5L14 9.5L19.5 18.5" fill="none" stroke="#fff" stroke-width="1.7" stroke-dasharray="2.2 1.6"/><circle cx="8.5" cy="18.5" r="2.4" fill="#fff"/><circle cx="14" cy="9.5" r="2.4" fill="#fff"/><circle cx="19.5" cy="18.5" r="2.4" fill="#fff"/>'},
    mystery:{label:"Mystery",color:"#1565c0",glyph:'<text x="14" y="19.6" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" fill="#fff">?</text>'},
    virtual:{label:"Virtual",color:"#00897b",glyph:'<path d="M6.2 14Q14 6.8 21.8 14Q14 21.2 6.2 14Z" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="14" cy="14" r="2.7" fill="#fff"/>'},
    earth:{label:"EarthCache",color:"#795548",glyph:'<path d="M5.8 20.2L11.3 10.8L14.9 16.4L17.4 13.1L22.2 20.2Z" fill="#fff"/><path d="M9.8 13.4L11.3 10.8L12.8 13.2" fill="none" stroke="#795548" stroke-width="1"/>'},
    letterbox:{label:"Letterbox",color:"#3949ab",glyph:'<rect x="7" y="9.6" width="14" height="9.6" rx="1.3" fill="none" stroke="#fff" stroke-width="1.8"/><path d="M7.4 10.4L14 15.4L20.6 10.4" fill="none" stroke="#fff" stroke-width="1.8"/>'},
    wherigo:{label:"Wherigo",color:"#00838f",glyph:'<rect x="9.8" y="6.8" width="8.4" height="14.4" rx="1.9" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="14" cy="18.3" r="1.1" fill="#fff"/><path d="M12 10.2H16" stroke="#fff" stroke-width="1.5"/>'},
    webcam:{label:"Webcam",color:"#546e7a",glyph:'<rect x="6.8" y="10.6" width="14.4" height="9.6" rx="1.9" fill="none" stroke="#fff" stroke-width="1.8"/><rect x="10.4" y="8.4" width="4.6" height="2.4" rx=".8" fill="#fff"/><circle cx="14" cy="15.4" r="2.6" fill="#fff"/>'},
    event:{label:"Event",color:"#c62828",glyph:'<rect x="7.4" y="9" width="13.2" height="11.4" rx="1.6" fill="none" stroke="#fff" stroke-width="1.8"/><path d="M7.4 12.8H20.6M10.8 7.2V10.6M17.2 7.2V10.6" stroke="#fff" stroke-width="1.8"/><rect x="10" y="15" width="2.6" height="2.6" fill="#fff"/>'},
    lab:{label:"Adventure Lab",color:"#8e24aa",shape:"hex",glyph:'<path d="M12.2 7.2H15.8M12.9 7.4V12L8.3 19.4Q7.7 20.8 9.2 20.8H18.8Q20.3 20.8 19.7 19.4L15.1 12V7.4" fill="none" stroke="#fff" stroke-width="1.7" stroke-linejoin="round"/><path d="M10.4 16.6H17.6L19.1 19.3Q19.4 20 18.6 20H9.4Q8.6 20 8.9 19.3Z" fill="#fff"/>'},
    other:{label:"Sonstige",color:"#757575",glyph:'<circle cx="14" cy="14" r="3.2" fill="#fff"/>'}
  };

  function kindOf(c){
    const t=String(c.type||"").toLowerCase()+" "+String(c.rawCacheType||"").toLowerCase();
    if(c.type==="Lab"||t.includes("lab"))return "lab";
    if(t.includes("multi"))return "multi";
    if(t.includes("mystery")||t.includes("unknown")||t.includes("puzzle"))return "mystery";
    if(t.includes("traditional"))return "traditional";
    if(t.includes("virtual"))return "virtual";
    if(t.includes("earth"))return "earth";
    if(t.includes("letterbox"))return "letterbox";
    if(t.includes("wherigo"))return "wherigo";
    if(t.includes("webcam"))return "webcam";
    if(t.includes("event")||t.includes("cito")||t.includes("celebration"))return "event";
    return "other";
  }

  function badge(cx,cy,fill,content){
    return `<circle cx="${cx}" cy="${cy}" r="5.2" fill="${fill}" stroke="#fff" stroke-width="1.4"/>${content}`;
  }
  const CHECK=(cx,cy)=>`<path d="M${cx-2.4} ${cy}l1.7 1.8l3.2-3.6" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;
  const BANG=(cx,cy)=>`<text x="${cx}" y="${cy+2.6}" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="8" font-weight="900" fill="#fff">!</text>`;
  const PLUS=(cx,cy)=>`<path d="M${cx-2.6} ${cy}H${cx+2.6}M${cx} ${cy-2.6}V${cy+2.6}" stroke="#17603f" stroke-width="1.7"/>`;

  /* state: {found, solved, warn, selected, planner} */
  function svg(kind,state={}){
    const k=KINDS[kind]||KINDS.other;
    const fill=state.found?"#9e9e9e":k.color;
    const ring=state.selected?"#0b3d2a":state.warn?"#d32f2f":"#fff";
    const rw=state.selected?3.2:state.warn?2.6:2;
    const body=k.shape==="hex"
      ? `<path d="M14 2.6L23.9 8.3V19.7L14 25.4L4.1 19.7V8.3Z" fill="${fill}" stroke="${ring}" stroke-width="${rw}" stroke-linejoin="round"/>`
      : `<circle cx="14" cy="14" r="11.2" fill="${fill}" stroke="${ring}" stroke-width="${rw}"/>`;
    let extra="";
    if(state.selected)extra+=badge(24,5,"#17603f",CHECK(24,5));
    else if(state.planner)extra+=badge(24,5,"#fff",PLUS(24,5)).replace('fill="#fff" stroke="#fff"','fill="#fff" stroke="#17603f"');
    else if(state.warn)extra+=badge(24,5,"#d32f2f",BANG(24,5));
    else if(state.solved&&kind==="mystery")extra+=badge(24,5,"#2e7d32",CHECK(24,5));
    if(state.found&&!state.selected)extra+=badge(24,23,"#616161",CHECK(24,23));
    return `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="-1 -1 30 30" style="overflow:visible">${body}${k.glyph}${extra}</svg>`;
  }

  const cache=new Map();
  function icon(c,state={}){
    const kind=kindOf(c);
    const key=kind+"|"+["found","solved","warn","selected","planner"].map(s=>state[s]?1:0).join("");
    if(!cache.has(key)){
      cache.set(key,L.divIcon({html:svg(kind,state),className:"cr-cache-icon"+(state.found?" is-found":""),
        iconSize:[30,30],iconAnchor:[15,15],popupAnchor:[0,-13],tooltipAnchor:[13,0]}));
    }
    return cache.get(key);
  }

  function legendHtml(){
    const order=["traditional","multi","mystery","lab","virtual","earth","letterbox","wherigo","webcam","event"];
    const rows=order.map(k=>`<div class="cr-legend-row">${svg(k)}<span>${KINDS[k].label}</span></div>`).join("");
    const states=`<div class="cr-legend-row">${svg("mystery",{solved:true})}<span>Mystery gelöst</span></div>`+
      `<div class="cr-legend-row">${svg("traditional",{found:true})}<span>Gefunden / erledigt</span></div>`+
      `<div class="cr-legend-row">${svg("traditional",{warn:true})}<span>Warnhinweis</span></div>`;
    return `<div class="cr-legend-grid">${rows}${states}</div>`;
  }

  window.CR_ICONS={kindOf,svg,icon,legendHtml,KINDS};
})();
