"use client";
import { useEffect, useMemo, useState } from "react";
import { Download, FileCheck2, Play, ShieldAlert, UploadCloud } from "lucide-react";
import { uploadPrivateFile } from "@/lib/blob-upload";

type Candidate = Record<string, any>;
function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}
export default function NegativeStockWorkspace({initialSession}:{initialSession?:Candidate|null}) {
  const [master, setMaster] = useState<File | null>(null);
  const [negative, setNegative] = useState<File | null>(null); const [verificationFile,setVerificationFile]=useState<File|null>(null); const [masterPathname,setMasterPathname]=useState(""); const [negativePathname,setNegativePathname]=useState(""); const [manualSource,setManualSource]=useState(""); const [manualTarget,setManualTarget]=useState(""); const [manualQty,setManualQty]=useState("1"); const [manualConv,setManualConv]=useState("1");
  const [threshold, setThreshold] = useState("0.80");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [combos, setCombos] = useState<Candidate[]>([]);
  const [summary, setSummary] = useState<Record<string, number> | null>(null); const [byCategory,setByCategory]=useState<Candidate[]>([]); const [categoryFilter,setCategoryFilter]=useState("All"); const [candidateQuery,setCandidateQuery]=useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0,10).split("-").reverse().join("-"));
  const [prepared, setPrepared] = useState("SWASTHIK");
  const [checked, setChecked] = useState("IRSHAD");
  const [verified, setVerified] = useState("THALLATH");
  const [prefix, setPrefix] = useState("SML");
  const [remarks, setRemarks] = useState("OUTER BREAK FOR NEGATIVE STOCK");
  const [perSheet, setPerSheet] = useState("11");
  const selected = useMemo(() => candidates.filter(c => c.use !== false), [candidates]);
 const visibleCandidates = useMemo(()=>candidates.map((row,index)=>({row,index})).filter(({row})=>(categoryFilter==="All"||row.category===categoryFilter)&&(!candidateQuery||String(row.neg_desc||"").toLowerCase().includes(candidateQuery.toLowerCase())||String(row.neg_bc||"").includes(candidateQuery)||String(row.par_desc||"").toLowerCase().includes(candidateQuery.toLowerCase())||String(row.par_bc||"").includes(candidateQuery))),[candidates,categoryFilter,candidateQuery]);
 useEffect(()=>{if(initialSession&&Array.isArray(initialSession.candidates)){setCandidates(initialSession.candidates.map((row:Candidate)=>({...row,use:row.use!==false})));setCombos([]);setByCategory([]);setSummary({master_items:0,negative_lines:Number(initialSession.neg_lines||0),negative_value:Number(initialSession.neg_value||0),candidate_count:Number(initialSession.n_candidates||initialSession.candidates.length),combo_review_count:0,swap_count:0});setMessage("Saved session restored from MongoDB. Source files are not stored in the session; saved candidates are ready for review and export.");}},[initialSession]);
  async function analyze() {
    if (!master || !negative) { setMessage("Upload both the master CSV and negative-stock XLSX report."); return; }
    setBusy(true); setMessage("Reading source files and running the conservative matcher…");
    try {
      const masterBlob = await uploadPrivateFile(master); const negativeBlob = await uploadPrivateFile(negative); setMasterPathname(masterBlob.pathname); setNegativePathname(negativeBlob.pathname); setMessage("Files uploaded privately. Running analysis…");
      const response = await fetch("/api/backend/negative-stock/analyze/blob", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({master_pathname: masterBlob.pathname, negative_pathname: negativeBlob.pathname, threshold: Number(threshold)}) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Analysis failed.");
      setCandidates((result.candidates || []).map((row: Candidate) => ({...row, use: row.use !== false})));
      setCombos(result.combos || []); setSummary(result.summary || null); setByCategory(result.by_category || []);
      setMessage("Analysis completed. Candidates are suggestions only; verify each pair against the shelf.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Analysis failed."); }
    finally { setBusy(false); }
  }
  function toggle(index: number) { setCandidates(rows => rows.map((row,i) => i===index ? {...row,use:row.use===false} : row)); }
  async function downloadVerification() {
    try {
      const response = await fetch("/api/backend/negative-stock/verification", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({candidates:selected})});
      if (!response.ok) { const d=await response.json(); throw new Error(d.detail || "Could not generate verification sheet."); }
      saveBlob(await response.blob(),"STK-ADJ-Verification.xlsx");
    } catch(e) { setMessage(e instanceof Error ? e.message : "Verification export failed."); }
  }
  async function addManualPair() {
    if (!masterPathname || !negativePathname) { setMessage("Run stock analysis first; manual pairs require the uploaded masterlist and negative report."); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/backend/negative-stock/manual-pair", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({master_pathname:masterPathname,negative_pathname:negativePathname,source_barcode:manualSource,target_barcode:manualTarget,outer_qty:Number(manualQty),conversion:Number(manualConv)})});
      const data = await response.json(); if(!response.ok) throw new Error(data.detail || "Manual pair could not be added.");
      setCandidates(old=>[...old,{...data.candidate,use:true}]); setManualSource(""); setManualTarget("");
      setMessage("Manual pair added to the candidate list. Verify the source and target physically before generating sheets.");
    } catch(e) { setMessage(e instanceof Error?e.message:"Manual pair failed."); }
    finally { setBusy(false); }
  }
  async function applyVerification() {
    if (!verificationFile || !candidates.length) { setMessage("Choose the completed staff verification workbook first."); return; }
    setBusy(true);
    try {
      const form = new FormData(); form.append("file", verificationFile); form.append("candidates_json", JSON.stringify(candidates));
      const response = await fetch("/api/backend/negative-stock/verification/apply", {method:"POST",body:form});
      const data = await response.json(); if (!response.ok) throw new Error(data.detail || "Verification import failed.");
      setCandidates(data.candidates || []);
      setMessage("Verification imported: "+data.verified_count+" confirmed, "+data.rejected_count+" rejected or unconfirmed.");
    } catch(e) { setMessage(e instanceof Error ? e.message : "Verification import failed."); }
    finally { setBusy(false); }
  }
  async function build() {
    if (!selected.length) { setMessage("Select at least one candidate."); return; }
    setBusy(true); setMessage("Building adjustment workbook, working reconciliation and iTrade TXT files…");
    try {
      const response=await fetch("/api/backend/negative-stock/build",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({candidates:selected,date,prepared,checked,verified,prefix,remarks,pairs_per_sheet:Number(perSheet),live:true})});
      if(!response.ok){const d=await response.json();throw new Error(d.detail||"Build failed.");}
      const net=response.headers.get("X-STK-ADJ-Net")||"0";
      const batch=response.headers.get("X-STK-ADJ-Saved-Batch");
      saveBlob(await response.blob(),"STK-ADJ-"+date.replaceAll("-","")+".zip");
      setMessage("Generated "+selected.length+" selected pairs. TXT net residual: AED "+net+". "+(batch?"Batch saved to MongoDB.":"MongoDB archive not configured; download saved locally."));
    } catch(e) { setMessage(e instanceof Error ? e.message : "Workbook generation failed."); }
    finally { setBusy(false); }
  }
  return <div style={{display:"grid",gap:14}}>
    <div className="card">
      <h3>Source files</h3><p>Use the iTrade masterlist CSV and the negative-stock report exported from iTrade.</p>
      <div className="grid">
        <div style={{gridColumn:"span 6"}}><label className="status">Masterlist CSV</label><div className="dropzone"><UploadCloud size={20}/><input type="file" accept=".csv,text/csv" onChange={e=>setMaster(e.target.files?.[0]||null)}/><span className="status">{master?.name||"No masterlist selected"}</span></div></div>
        <div style={{gridColumn:"span 6"}}><label className="status">Negative report XLSX/XLS</label><div className="dropzone"><UploadCloud size={20}/><input type="file" accept=".xlsx,.xls" onChange={e=>setNegative(e.target.files?.[0]||null)}/><span className="status">{negative?.name||"No negative report selected"}</span></div></div>
      </div>
      <div className="toolbar" style={{marginTop:14}}><label className="status">Matching strictness <input value={threshold} onChange={e=>setThreshold(e.target.value)} style={{width:80,marginLeft:8}} /></label><button className="btn primary" disabled={busy||!master||!negative} onClick={analyze}><Play size={13} style={{display:"inline",marginRight:6}}/>{busy?"Processing…":"Analyze stock"}</button></div>
    </div>
    {summary&&<div className="grid">{Object.entries(summary).map(([key,value])=><div className="card" key={key} style={{gridColumn:"span 3"}}><div className="status">{key.replaceAll("_"," ")}</div><div className="metric">{value.toLocaleString()}</div></div>)}</div>}
    {byCategory.length>0&&<div className="card"><h3>Negative stock by category</h3><p>Category-level short value, line count and units from the uploaded negative report.</p><div style={{display:"grid",gap:10,marginTop:12}}>{byCategory.map((item,i)=>{const max=Math.max(...byCategory.map(x=>Math.abs(Number(x.value||0))),1);return <div key={String(item.category)+i} style={{display:"grid",gridTemplateColumns:"minmax(110px,1.2fr) 3fr 90px",gap:10,alignItems:"center"}}><span className="status">{item.category}</span><div style={{height:9,background:"#202b3c",borderRadius:20,overflow:"hidden"}}><div style={{height:"100%",width:(Math.abs(Number(item.value||0))/max*100)+"%",background:"#9b7bea",borderRadius:20}}/></div><span className="status" style={{textAlign:"right"}}>AED {Math.abs(Number(item.value||0)).toFixed(2)}</span></div>})}</div></div>}
    {message&&<div className="notice info">{message}</div>}
    {candidates.length>0&&<div className="card">
      <div className="toolbar" style={{justifyContent:"space-between",marginBottom:12}}><div><h3>Matching candidates</h3><p>{selected.length} of {candidates.length} selected. Confirm every suggested outer against physical stock.</p></div><div className="toolbar"><button className="btn" onClick={downloadVerification}><FileCheck2 size={13} style={{display:"inline",marginRight:5}}/>Verification sheet</button></div></div>
      <div className="toolbar" style={{marginBottom:10}}><input className="btn" placeholder="Search item or barcode" value={candidateQuery} onChange={e=>setCandidateQuery(e.target.value)}/><select className="btn" value={categoryFilter} onChange={e=>setCategoryFilter(e.target.value)}><option>All</option>{Array.from(new Set(candidates.map(c=>String(c.category||"")))).filter(Boolean).map(c=><option key={c}>{c}</option>)}</select><span className="status">{visibleCandidates.length} shown</span></div><div style={{overflowX:"auto"}}><table><thead><tr><th>Use</th><th>Negative item</th><th>Negative barcode</th><th>Outer item</th><th>Outer barcode</th><th>Conv.</th><th>Break qty</th><th>Cost drift</th><th>Verified</th><th>Actual shelf qty</th><th>Staff remarks</th><th>Warnings</th></tr></thead><tbody>{visibleCandidates.map(({row,index})=><tr key={String(row.neg_bc)+"-"+String(row.par_bc)+"-"+index}><td><input type="checkbox" checked={row.use!==false} onChange={()=>toggle(index)}/></td><td>{row.neg_desc}</td><td>{row.neg_bc}</td><td>{row.par_desc}</td><td>{row.par_bc}</td><td>{row.conv}</td><td>{row.outers_needed}</td><td>{row.cost_drift_pct==null?"—":Number(row.cost_drift_pct).toFixed(1)+"%"}</td><td>{row.verified?"YES":"—"}</td><td>{row.actual_shelf_qty??"—"}</td><td>{row.staff_remarks??"—"}</td><td>{row.problems||"—"}</td></tr>)}</tbody></table></div>
      <div className="notice" style={{marginTop:12}}><ShieldAlert size={14} style={{display:"inline",marginRight:6}}/>This tool only prepares proposed adjustments. It never posts stock movements to iTrade.</div>
    </div>}
    {candidates.length>0&&<div className="card"><h3>Manual barcode pair</h3><p>For repacking or pairs the matcher cannot find. Both barcodes must exist in the uploaded masterlist.</p><div className="grid"><div style={{gridColumn:"span 3"}}><label className="status">Outer / source barcode</label><input className="btn" style={{width:"100%"}} value={manualSource} onChange={e=>setManualSource(e.target.value)}/></div><div style={{gridColumn:"span 3"}}><label className="status">Single / target barcode</label><input className="btn" style={{width:"100%"}} value={manualTarget} onChange={e=>setManualTarget(e.target.value)}/></div><div style={{gridColumn:"span 2"}}><label className="status">Outer qty</label><input className="btn" style={{width:"100%"}} type="number" min="0.001" step="0.001" value={manualQty} onChange={e=>setManualQty(e.target.value)}/></div><div style={{gridColumn:"span 2"}}><label className="status">Conversion</label><input className="btn" style={{width:"100%"}} type="number" min="0.001" step="0.001" value={manualConv} onChange={e=>setManualConv(e.target.value)}/></div><div style={{gridColumn:"span 2",alignSelf:"end"}}><button className="btn primary" disabled={busy||!manualSource||!manualTarget} onClick={addManualPair}>Add pair</button></div></div></div>}
    {combos.length>0&&<div className="card"><h3>Manual review required</h3><p>Multipacks, combos and sets are deliberately excluded from automatic adjustment matching.</p><div style={{overflowX:"auto"}}><table><thead><tr><th>Barcode</th><th>Description</th><th>Reason</th></tr></thead><tbody>{combos.map((r,i)=><tr key={i}><td>{r.neg_bc}</td><td>{r.neg_desc}</td><td>{r.why}</td></tr>)}</tbody></table></div></div>}
    {candidates.length>0&&<div className="card"><h3>Staff verification round-trip</h3><p>Download the verification workbook, have staff confirm physical shelf quantities, then upload the completed workbook to update each candidate.</p><div className="toolbar"><input type="file" accept=".xlsx" onChange={e=>setVerificationFile(e.target.files?.[0]||null)}/><button className="btn primary" disabled={!verificationFile||busy} onClick={applyVerification}>Import completed verification</button></div></div>}
    {candidates.length>0&&<div className="card">
      <h3>Build adjustment outputs</h3><p>Generates the Excel adjustment workbook, individual and combined iTrade TXT files, and the working reconciliation workbook in one ZIP.</p>
      <div className="grid">
        {[["Date",date,setDate],["Prepared by",prepared,setPrepared],["Checked by",checked,setChecked],["Verified by",verified,setVerified],["TXT prefix",prefix,setPrefix],["Pairs per sheet",perSheet,setPerSheet],["Remarks",remarks,setRemarks]].map(([label,value,setter])=><div key={String(label)} style={{gridColumn:"span 4"}}><label className="status">{String(label)}</label><input className="btn" style={{width:"100%",textAlign:"left"}} value={String(value)} onChange={e=>(setter as (v:string)=>void)(e.target.value)}/></div>)}
      </div>
      <button className="btn primary" style={{marginTop:14}} disabled={busy||!selected.length} onClick={build}><Download size={13} style={{display:"inline",marginRight:6}}/>{busy?"Building…":"Generate adjustment ZIP"}</button>
    </div>}
  </div>;
}
