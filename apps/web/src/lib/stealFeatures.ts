/** Steal-list features, honest by construction: pure helpers, no fake data. */
export type MemoryUnitType='fact'|'event'|'person'|'place'|'preference'|'decision'|'milestone';
export type MemoryUnit={id:string;type:MemoryUnitType;text:string;occurredAt?:string;tags?:string[];sensitive?:boolean;status:'pending'|'approved'|'rejected';provenance:string};
export function approveUnit(u:MemoryUnit,decision:'approved'|'rejected'):MemoryUnit{return{...u,status:decision}}
/** Selective recall: approved only, sensitive only when explicitly allowed. */
export function selectiveRecall(units:MemoryUnit[],q:{types?:MemoryUnitType[];tags?:string[];from?:string;to?:string;allowSensitive?:boolean}):MemoryUnit[]{
 return units.filter(u=>u.status==='approved'&&(!u.sensitive||q.allowSensitive)&&(!q.types||q.types.includes(u.type))&&(!q.tags||q.tags.every(t=>u.tags?.includes(t)))&&(!q.from||(u.occurredAt??'')>=q.from)&&(!q.to||(u.occurredAt??'9999')<=q.to));}
export const INSTALLER_STEPS:Record<string,string[]>={claude:['Settings → Connectors → Add LoreBook MCP','Approve scopes in browser','Ask: What chapters of my life do you know?'],chatgpt:['Settings → Apps/Connectors → Add MCP server','Approve read scopes','Ask the chapters question'],gemini:['Gemini CLI: add MCP server','Authenticate in browser','Verify tools list'],muse:['Connect LoreBook in Muse connectors','Approve scopes','Verify recall']};
export function recallBenchmark(expected:string[],got:string[]){const e=new Set(expected),g=new Set(got);const tp=[...g].filter(x=>e.has(x)).length;return{precision:g.size?tp/g.size:0,recall:e.size?tp/e.size:0,tp};}
export const MEM_RESCUE={deadline:'2027-01-15',steps:['Export from Mem before shutdown','Drop .zip in Import Lore → Mem rescue','Preview dated stories','Approve import'],honest:'Importer built; real Mem sample untested.'};
export const PAYWALL_CAPTURE={trigger:'after first successful chapters answer',founding:'$79/yr or $10/mo proposed, no checkout wired',neverPaywalled:['export','delete','disconnect','consent revoke']};
export const EXPORT_DATABASES=['Markdown','PDF','JSON','CSV','SQLite-ready JSON tables'];
export function wrappedYear(units:MemoryUnit[],year:number){const inYear=units.filter(u=>u.status==='approved'&&u.occurredAt?.startsWith(String(year)));const byType:Record<string,number>={};for(const u of inYear)byType[u.type]=(byType[u.type]??0)+1;return{year,total:inYear.length,byType,topTags:[...new Set(inYear.flatMap(u=>u.tags??[]))].slice(0,10),note:'Counts only from approved units; photos/memories shown only if user imported them.'};}
