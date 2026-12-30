import React, {useEffect, useState} from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PGlite } from "@electric-sql/pglite";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { Route as PriceRoute } from "@/routes/pricing";
import { Route as OrderRoute } from "@/routes/payments";
import { verifySeed, errorCode } from "./session.mjs";
import { createLab } from "./lab.mjs";
import { connectTrial } from "./fixtures.jsx";

const Pricing = PriceRoute.options.component, Payments = OrderRoute.options.component;
const root = document.getElementById("root");
const client = new QueryClient({defaultOptions:{
  queries:{networkMode:"always",retry:false,refetchOnWindowFocus:false,refetchOnReconnect:false},
  mutations:{networkMode:"always",retry:false}
}});
let lab, locked=false;
const warn = text => {
  const box = document.getElementById("hint");
  box.textContent=text;
  window.clearTimeout(warn.timer);
  warn.timer=window.setTimeout(()=>{box.textContent=""},4600);
};
const paintReceipt = () => {
  const canvas=document.createElement("canvas");
  canvas.width=760;canvas.height=420;
  const c=canvas.getContext("2d");
  c.fillStyle="#f2faf9"; c.fillRect(0,0,760,420);
  c.fillStyle="#215e70"; c.fillRect(0,0,760,12);
  c.textAlign="center";c.direction="rtl";
  c.font="bold 38px Tajawal,sans-serif";
  c.fillText("إيصال تجريبي",380,112);
  c.fillStyle="#21354b";c.font="bold 44px Tajawal,sans-serif";
  c.fillText("مسارات   /   اشتراك شهر واحد",380,205);
  c.font="30px Tajawal,sans-serif";c.fillText("مفيش تحويل حقيقي. الصورة دي للتجربة بس.",380,310);
  return canvas.toDataURL("image/png").split(",")[1];
};
const back = () => location.reload();
let phase="seed";
async function openTrial(free,go,notify) {
  const seed=JSON.parse(document.getElementById("seed").textContent);
  const bytes=key=>Uint8Array.fromBase64(seed[key]);
  phase="engine";
  const db=await PGlite.create({
    pgliteWasmModule:await WebAssembly.compile(bytes("engine")),
    initdbWasmModule:await WebAssembly.compile(bytes("initdb")),
    fsBundle:new Blob([bytes("assets")]),
    loadDataDir:new Blob([bytes("database")],{type:"application/x-gzip"})
  });
  await verifySeed(db,seed.people,name=>{phase=name});
  phase="open";
  lab=await createLab(db,seed.people,free);
  await document.fonts.ready;
  connectTrial({lab,people:seed.people,go,notify,receipt:paintReceipt()});
  return lab.state();
}
function App(){
 const [screen,setScreen]=useState("choose");
 const [state,setState]=useState(null);
 const [busy,setBusy]=useState(false);
 const [err,setErr]=useState("");
 const [advanced,setAdvanced]=useState(false);
 const fail=e=>{
   setErr(phase+" "+errorCode(e));setBusy(false);
 };
 const refresh=()=>lab.state().then(setState).catch(fail);
 function notify(message){if(message)warn(message);else void refresh()}
 function go(id){if(!id)return;setScreen("order");void refresh();window.scrollTo(0,0)}
 async function choose(free){
   if(locked)return;locked=true;setScreen("boot");
   try{
     const first=await openTrial(free,go,notify);
     if(first.paidSource||first.orderId||first.allowed!==free)throw Error();
     setState(first);setScreen("price");phase="screen";
   }catch(e){fail(e)}
 }
 async function action(kind){
   if(busy||!lab)return;
   setBusy(true);phase=kind;
   try{
     if(kind==="approve")await lab.confirm();
     else {await lab.advance();setAdvanced(true)}
     await Promise.all(["commerce-order","commerce-my","user-subscription"].map(key=>
       client.invalidateQueries({queryKey:[key]})));
     setState(await lab.state());phase="screen";
   }catch(e){fail(e)}finally{setBusy(false)}
 }
 useEffect(()=>{if(screen==="order")window.scrollTo(0,0)},[screen]);
 const free=!!state?.free, active=!!state?.allowed;
 const tag=state?.paid?(free?"scheduled":active?"open":"ended"):state?.pending?"pending":state?.orderId?"created":"initial";
 return <div id="journey" data-screen={screen} data-state={tag} data-gate={active?"open":"locked"} data-source={state?.paidSource?"paid":"none"} data-start={state?.start||""} data-end={state?.end||""} data-free-end={state?.freeEnd||""}>
  <header className="ribbon"><strong>تجربة خاصة · مفيش دفع حقيقي</strong>
   {screen!=="choose"&&<button onClick={back} type="button">ابدأ من الأول</button>}
  </header>
  {err?<section className="panel" role="alert" data-fault={err}><h1>التجربة وقفت هنا</h1>
    <p>مفيش مبلغ اتخصم. ابدأ من الأول لو حابب تجرّب تاني.</p></section>:
  screen==="choose"?<main className="start">
    <section className="panel">
     <img src={document.getElementById("brand").src} alt="مسارات" width="155"/>
     <h1>شهر الاشتراك بيبدأ إمتى؟</h1>
     <p>جرّب تشتري شهر في باقة Pro وشوف الدرس بيفتح إمتى. الأسعار والبيانات للتجربة بس، ومفيش حاجة بتتسجّل على الموقع.</p>
     <p className="mt-3">حساب الشهر من بعد الفترة المجانية موجود في التجربة هنا، ولسه ما اتفعّلش على الموقع.</p>
     <div className="choices">
      <button data-id="regular" onClick={()=>choose(false)}><b>من غير فترة مجانية</b><span>ابدأ والدرس مقفول، وشوف إيه اللي بيحصل بعد تأكيد الدفع.</span></button>
      <button data-id="free" onClick={()=>choose(true)}><b>وأنا في فترة مجانية</b><span>جرّب وفيه ٣ أيام مجانية فاضلة، وشوف الشهر المدفوع هيتحسب من إمتى.</span></button>
     </div>
    </section></main>:
  screen==="boot"?<div className="panel" role="status">بنجهّز حساب التجربة…</div>:
  <>
   <section className="guide">
    <div><b>التجربة دي لشهر Pro بس</b>
    <p>{screen==="price"?
     state.pending?"اضغط على «الطلبات» عشان تشوف حالة طلبك.":"اختار «ادفع شهريًا»، وبعدها إنستا باي. استخدم الإيصال الجاهز، من غير أي تحويل.":
     state.paid?free?"الفترة المجانية لسه شغّالة. الشهر المدفوع هيبدأ بعدها، فمش هتخسر الـ٣ أيام.":advanced?"قدّمنا الوقت بالمحاكاة. تواريخ الاشتراك اتحرّكت عشان تشوف نهاية الشهر.":"الدفع اتأكد. شوف تواريخ الاشتراك تحت وجرّب توصل لنهاية الشهر.":
     state.expired?"مهلة الطلب خلصت. ابدأ من الأول.":"الإيصال وصل ولسه مستني المراجعة. جرّب دلوقتي دور الإدارة."}</p></div>
    <div className="gate"><div><b>درس تجريبي · {active?"مفتوح":"مقفول"}</b><p>
     {state.paidSource?"اشتراكك شغّال وحصة المساعد متاحة.":free?"الدرس مفتوح ضمن الفترة المجانية.":advanced?"مدة الاشتراك خلصت.":"لسه مفيش اشتراك شغّال."}</p></div>
     {screen==="order"&&state.pending&&!state.paid&&!state.expired&&<button className="do" data-id="approve" disabled={busy} onClick={()=>action("approve")}>الإدارة أكّدت الدفع</button>}
     {screen==="order"&&state.paid&&!free&&active&&!advanced&&<button className="do" data-id="advance" disabled={busy} onClick={()=>action("advance")}>قدّم الوقت شهر (محاكاة)</button>}
    </div>
   </section>
   <div className="actual">{screen==="price"?<Pricing/>:<Payments/>}</div>
  </>}
 </div>;
}
const limit=()=>{
 for(const a of document.querySelectorAll('[role="dialog"] a[href="#"]')){
   if(a.textContent.trim()==="الطلبات")a.dataset.order="true";
 }
 const select=document.querySelector('[role="dialog"] fieldset select');
 if(select){
   for(const opt of select.options){
     if(opt.value==="instapay")continue;
     if(opt.value==="stripe"&&opt.textContent!=="اختار إنستا باي") opt.textContent="اختار إنستا باي";
     opt.disabled=true;opt.hidden=true;
   }
   const detached=select.closest("fieldset");
   detached.dataset.method=select.value;
 }
 for(const a of document.querySelectorAll("a[href]")){
   if(!a.getAttribute("href").startsWith("#")){a.removeAttribute("href");a.addEventListener("click",()=>warn("ده برّه التجربة."))}
 }
};
new MutationObserver(limit).observe(root.parentNode,{childList:true,subtree:true});
document.addEventListener("change",()=>queueMicrotask(limit));
document.addEventListener("submit",e=>e.preventDefault(),true);
document.addEventListener("click",e=>{
 const a=e.target.closest("a");
 if(a)e.preventDefault();
 const blocked=e.target.closest('fieldset[data-method="stripe"] button');
 if(blocked){e.preventDefault();e.stopPropagation();warn("اختار إنستا باي الأول.")}
},true);
createRoot(root).render(<QueryClientProvider client={client}><LocaleProvider initialLocale="ar-EG" effectiveLocale="ar-EG"><App/></LocaleProvider></QueryClientProvider>);
