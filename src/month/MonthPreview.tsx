import { useCallback, useEffect, useId, useRef, useState, type ComponentType } from "react";
import { Check } from "lucide-react";
import { CheckoutStep } from "@/components/commerce/CheckoutStep";
import { Button, type ButtonProps } from "@/components/ui/button";

import { CouponEntryFeedback, type CouponEntryState } from "@/components/commerce/CouponEntryFeedback";
import { CheckoutReviewStatus } from "@/components/commerce/CheckoutReviewStatus";
import { checkoutFeedbackCopy } from "@/components/commerce/CheckoutFeedbackCopy";
type Proof = {
  asOfMs:number;
  accessUntilMs:number|null;
  canReplay:boolean;canReset:boolean;needsConsent:boolean;invitePending:boolean;
  priorUntilMs:number|null;
  review:string|null;
  lesson?:{ar:Lesson;en:Lesson};
};
type ReturnState = Proof & {
  stage:"blocked_offer"|"used"|"review"|"ended"|"replace"|"stop_required";
  replacementReason:null|"expired_order"|"closed_renewal";
};
type Display = Offer | ReturnState;
const dayCairo = new Intl.DateTimeFormat("en-GB",{
  timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"
});
function sameWindow(a:Offer,b:Offer) {
  if(a.basis!==b.basis || !a.startsAtMs || !b.startsAtMs || !a.endsAtMs || !b.endsAtMs)return false;
  if(a.basis==="after_balance")return a.startsAtMs===b.startsAtMs && a.endsAtMs===b.endsAtMs;
  return a.basis==="from_availability" && dayCairo.format(a.startsAtMs)===dayCairo.format(b.startsAtMs) &&
    dayCairo.format(a.endsAtMs)===dayCairo.format(b.endsAtMs);
}
function validProof(v:Display,cmd:Command) {
  if(!validTime(v.asOfMs) || ![v.canReplay,v.canReset,v.needsConsent,v.invitePending].every(x=>typeof x==="boolean") ||
    (v.accessUntilMs!==null && (!validTime(v.accessUntilMs) || v.accessUntilMs<=v.asOfMs)) ||
    v.priorUntilMs!==(v.stage==="active"?null:v.accessUntilMs))return false;
  if(cmd==="monthLesson"){
    if(!v.accessUntilMs || !v.lesson || Object.keys(v.lesson).length!==2 ||
       !validLesson(v.lesson.ar) || !validLesson(v.lesson.en))return false;
  }else if("lesson" in v)return false;
  if("pricing" in v) return valid(v,cmd) && typeof v.isReplacement==="boolean" &&
    (v.stage==="choose" ? ["after_balance","from_availability"].includes(v.basis??"") : v.basis===null) &&
    (v.stage!=="active" || !!v.accessUntilMs) && (!v.canReplay || (v.stage==="active" && v.amountMinor>0));
  return ["used","blocked_offer","review","ended","replace","stop_required"].includes(v.stage) && !v.canReplay &&
    (v.stage!=="ended" || v.accessUntilMs===null) &&
    (v.stage==="stop_required"?typeof v.review==="string" && !!v.review.trim():v.review===null) &&
    (v.stage==="replace"?v.replacementReason==="expired_order"||v.replacementReason==="closed_renewal":v.replacementReason===null);
}
type Locale = "ar-EG" | "en";
type Lesson = { title:string; body:string; note:string };
type Offer = Proof & {
  basis:"after_balance"|"from_availability"|null; isReplacement:boolean;
  stage:"choose"|"open"|"wait"|"active";
  originalMinor:number; discountMinor:number; amountMinor:number;
  pricing:"regular"|"discounted"|"complimentary"; invitation:boolean;
  currency:"EGP"; plan:"pro"; market:"EG"; interval:"month";
  startsAtMs:number|null; endsAtMs:number|null; priorUntilMs:number|null;
  review:string|null; repeated:boolean; notice:null|"updated"|"pending"|"renewal"|"replacement"|"coupon_unavailable";
  renewal:null|{enabled:boolean;amountMinor:number;currency:"EGP";dueAtMs:number;canStop:boolean};
  lesson?:{ar:Lesson;en:Lesson};
};
type Result = Display | { stage:"unavailable" };
declare global {
  interface Window {
    monthView(): Promise<Result>;
    monthChoose(code?:string): Promise<Result>;
    monthAccept(review:string): Promise<Result>;
    monthStop(review:string): Promise<Result>;
    monthReset(): Promise<Result>;
    monthContinue(): Promise<Result>;
    monthLesson(): Promise<Result>;
    monthConfirm(): Promise<Result>;
    monthRepeat(): Promise<Result>;
  }
}
type Command = "monthView"|"monthChoose"|"monthAccept"|"monthStop"|"monthReset"|"monthContinue"|"monthLesson"|"monthConfirm"|"monthRepeat";
const validTime = (n: number|null): n is number => n!==null && Number.isSafeInteger(n) && n>0 && n<8640000000000000;
function validLesson(value: Lesson | undefined) {
  return !!value && Object.keys(value).length===3 && [value.title,value.body,value.note].every(x=>typeof x==="string" && !!x.trim());
}
function valid(v: Offer, cmd: Command) {
  if(!["choose","open","wait","active"].includes(v.stage) ||
     v.plan!=="pro" || v.market!=="EG" || v.currency!=="EGP" || v.interval!=="month" ||
     ![v.originalMinor,v.discountMinor,v.amountMinor].every(Number.isSafeInteger) ||
     v.originalMinor<=0 || v.discountMinor<0 || v.amountMinor<0 ||
     v.originalMinor-v.discountMinor!==v.amountMinor ||
     v.pricing!==(v.amountMinor===0?"complimentary":v.discountMinor>0?"discounted":"regular") ||
     typeof v.invitation!=="boolean" || (v.invitation && v.amountMinor!==0) ||
     (!v.amountMinor && (v.stage==="open" || v.stage==="wait" || v.repeated)) ||
     typeof v.repeated!=="boolean" || (v.repeated && v.stage!=="active") ||
     ![null,"updated","pending","renewal","replacement","coupon_unavailable"].includes(v.notice) ||
     !(v.priorUntilMs===null || validTime(v.priorUntilMs))) return false;
  if(v.stage==="choose" ? (typeof v.review!=="string" || !v.review.trim()) : v.review!==null) return false;
  if(v.startsAtMs===null || v.endsAtMs===null) {
    if(v.startsAtMs!==null || v.endsAtMs!==null || !["open","wait"].includes(v.stage)) return false;
  } else if(!validTime(v.startsAtMs) || !validTime(v.endsAtMs) || v.endsAtMs<=v.startsAtMs || v.stage==="wait") return false;
  const r=v.renewal;
  if(r!==null && (!r || typeof r.enabled!=="boolean" || typeof r.canStop!=="boolean" ||
    r.currency!=="EGP" || !Number.isSafeInteger(r.amountMinor) || r.amountMinor<=0 || !validTime(r.dueAtMs))) return false;
  if(cmd==="monthLesson") return (v.stage==="active" || !!v.priorUntilMs) &&
    !!v.lesson && Object.keys(v.lesson).length===2 && validLesson(v.lesson.ar) && validLesson(v.lesson.en);
  if("lesson" in v) return false;
  return true;
}
function sameOffer(a:Offer,b:Offer) {
  return a.review===b.review && a.amountMinor===b.amountMinor && a.originalMinor===b.originalMinor &&
    a.invitation===b.invitation && sameWindow(a,b) && a.isReplacement===b.isReplacement && a.needsConsent===b.needsConsent &&
    a.renewal?.enabled===b.renewal?.enabled && a.renewal?.amountMinor===b.renewal?.amountMinor &&
    a.renewal?.dueAtMs===b.renewal?.dueAtMs && a.renewal?.canStop===b.renewal?.canStop;
}
const cardClass =
  "glass min-w-0 rounded-2xl border border-primary/30 bg-primary/[0.03] p-6 md:p-8 flex flex-col relative overflow-hidden";

function ActionButton({ children, ...props }: ButtonProps) {
  return (
    <Button type="button" size="lg" className="h-auto min-h-10 w-full py-2" {...props}>
      <span className="min-w-0 whitespace-normal text-center leading-tight">{children}</span>
    </Button>
  );
}

export function MonthPreview({
  TimingNote,
  onPlans,
  locale,
}: {
  onPlans: ()=>void;
  TimingNote: ComponentType<{ title: string; description: string }>;
  locale: Locale;
}) {
  const en=locale==="en";
  const t=(ar:string,eng:string)=>en?eng:ar;
  const [view,show]=useState<Display|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<"blocked"|"unavailable"|null>(null);
  const [code,setCode]=useState("");
  const [dialog,setDialog]=useState(false);
  const [lesson,setLesson]=useState<Lesson|null>(null);
  const locked=useRef(false),generation=useRef(0);
  const statusRef=useRef<HTMLHeadingElement>(null);
  const returnFocusRef=useRef<HTMLElement|null>(null);
  const heading=useId(),coupon=useId(),content=useId();
  const [feedback,setFeedback]=useState<CouponEntryState>("idle");
  const codeRef=useRef<HTMLInputElement>(null);
  const reviewId=useId(),feedbackId=useId();
  const [proofStart,remember]=useState<{tick:number;wall:number}|null>(null);
  const recheck=useRef<"monthView"|"monthLesson">("monthView");
  const words=checkoutFeedbackCopy[locale];
  const refreshing=useRef(false);
  const pending=useRef<{cmd:Command;prior:Display;input?:string}|null>(null);
  const request=useCallback(async function run(cmd:Command,prior?:Display,input?:string,quiet=false):Promise<void>{
    if(document.hidden)return;
    if(locked.current){
      if(refreshing.current && !quiet && prior && !pending.current){
        pending.current={cmd,prior,input};
        setBusy(true);
      }
      return;
    }
    refreshing.current=quiet;
    locked.current=true;
    const seq=++generation.current;
    const anchor={tick:performance.now(),wall:Date.now()};
    const typing=cmd==="monthChoose" && input!==undefined;
    if(!quiet){setBusy(true);setLesson(null);recheck.current="monthView";}
    if(typing)setFeedback("checking");
    try {
      let response:Result;
      if(cmd==="monthAccept" || cmd==="monthStop") {
        if(!prior?.review || (prior.stage!=="choose" && !(cmd==="monthStop" && prior.stage==="stop_required")))throw Error();
        response=await window[cmd](prior.review);
      } else if(cmd==="monthLesson"){
        try{response=await window.monthLesson()}
        catch{
          if(seq!==generation.current || document.hidden)return;
          cmd="monthView";
          response=await window.monthView();
        }
      } else if(typing) response=await window.monthChoose(input);
      else response=await (window[cmd] as ()=>Promise<Result>)();
      if(seq!==generation.current || document.hidden)return;
      if(response.stage==="unavailable") {
        setError("unavailable");setDialog(false);show(null);setLesson(null);setCode("");setFeedback("idle");
        return;
      }
      const v=response;
      if(!validProof(v,cmd))throw Error();
      if(v.accessUntilMs!==null && v.accessUntilMs-v.asOfMs<=Math.max(performance.now()-anchor.tick,Date.now()-anchor.wall))throw Error();
      if(prior && "pricing" in prior && prior.invitation && "pricing" in v && !v.invitation &&
        v.notice!=="pending" && v.stage==="choose")throw Error();
      // A different tab can win. Render only the fresh result, never apply the old confirmation again.
      const open=cmd==="monthChoose" && input===undefined && v.stage==="choose" && v.amountMinor>0 &&
        !!prior && prior.stage==="choose" && sameOffer(prior,v);
      if(cmd==="monthAccept")returnFocusRef.current=statusRef.current;
      const unchanged=quiet && prior?.stage==="choose" && v.stage==="choose" && sameOffer(prior,v);
      if(!unchanged)setDialog(open);
      const keepLesson=cmd==="monthLesson" && (!quiet || recheck.current==="monthLesson");
      recheck.current=keepLesson?"monthLesson":"monthView";
      setError(null);remember(anchor);
      setLesson(keepLesson && v.lesson ? (locale==="en"?v.lesson.en:v.lesson.ar) : null);
      const rejected=v.stage==="choose" && v.notice==="coupon_unavailable";
      if(!unchanged && cmd!=="monthLesson"){
        setFeedback(rejected?"unavailable":"idle");
        if(!rejected || !typing)setCode("");
      }
      const {lesson:_content,...display}=v;
      show(display);
      const next=pending.current;
      if(quiet && next){
        const prev=next.prior;
        const same=prev.stage===v.stage && prev.accessUntilMs===v.accessUntilMs &&
          prev.canReset===v.canReset && prev.invitePending===v.invitePending &&
          prev.needsConsent===v.needsConsent && prev.review===v.review &&
          ("pricing" in prev && "pricing" in v ?
            (v.stage==="choose"?sameOffer(prev,v):
              prev.amountMinor===v.amountMinor && prev.originalMinor===v.originalMinor &&
              prev.invitation===v.invitation && prev.startsAtMs===v.startsAtMs &&
              prev.endsAtMs===v.endsAtMs && prev.canReplay===v.canReplay)
            : !("pricing" in prev) && !("pricing" in v) && prev.replacementReason===v.replacementReason);
        if(same){
          pending.current=null;locked.current=false;
          return run(next.cmd,display,next.input);
        }
      }
      if(rejected && typing)requestAnimationFrame(()=>codeRef.current?.focus());
      else if(!open && cmd!=="monthView" && cmd!=="monthLesson")requestAnimationFrame(()=>statusRef.current?.focus());
    } catch {
      if(seq!==generation.current)return;
      show(null);setLesson(null);setDialog(false);setError("blocked");setCode("");
      setFeedback(typing?"connectionError":"idle");
    } finally {
      if(seq===generation.current){pending.current=null;refreshing.current=false;locked.current=false;setBusy(false)}
    }
  },[locale]);
  useEffect(()=>{
    let suspended=false;
    function hide(){
      if(suspended)return;
      suspended=true;
      generation.current++;
      refreshing.current=false;pending.current=null;
      locked.current=false;
      show(null);setLesson(null);setDialog(false);setCode("");setBusy(false);setError(null);setFeedback("idle");
    }
    function refresh(){
      if(document.hidden){hide();return}
      if(!suspended)return;
      suspended=false;
      void request(recheck.current);
    }
    function accountChanged(){
      recheck.current="monthView";
      hide();refresh();
    }
    if(!document.hidden)void request("monthView");else suspended=true;
    window.addEventListener("pagehide",hide);
    window.addEventListener("pageshow",refresh);
    window.addEventListener("month-session-change",accountChanged);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{
      generation.current++;locked.current=false;refreshing.current=false;pending.current=null;
      window.removeEventListener("pagehide",hide);
      window.removeEventListener("pageshow",refresh);
      window.removeEventListener("month-session-change",accountChanged);
      document.removeEventListener("visibilitychange",refresh);
    };
  },[request]);
  useEffect(()=>{

    if(!view || !proofStart)return;
    const until=view.accessUntilMs;
    if(until===null && !dialog)return;
    let timer=0,lastTick=performance.now(),lastWall=Date.now();
    const check=()=>{
      if(document.hidden)return;
      const elapsed=Math.max(performance.now()-proofStart.tick,Date.now()-proofStart.wall);
      const left=until===null?Infinity:until-view.asOfMs-elapsed;
      const jumped=Math.max(performance.now()-lastTick,Date.now()-lastWall)>5000;
      lastTick=performance.now();lastWall=Date.now();
      if(left<=0 || jumped){
        if(locked.current){setLesson(null);setDialog(false);show(null);return;}
        setLesson(null);setDialog(false);show(null);
        void request(left<=0?"monthView":lesson?"monthLesson":"monthView");
        return;
      }
      if(elapsed>=60000 && !locked.current)void request(recheck.current,view,undefined,true);
      timer=window.setTimeout(check,Math.min(1000,Math.max(1,left)));
    };
    check();
    return ()=>window.clearTimeout(timer);
  },[view,lesson,proofStart,request,dialog]);
  const cash=(n:number)=>{
    const x=new Intl.NumberFormat(en?"en-GB":"ar-EG-u-nu-latn",{maximumFractionDigits:2}).format(n/100);
    return en?"EGP "+x:x+" جنيه";
  };
  const date=(ms:number)=>new Intl.DateTimeFormat(en?"en-GB":"ar-EG-u-nu-latn",{
    timeZone:"Africa/Cairo",dateStyle:"long",timeStyle:"short"
  }).format(ms);
  if(error)return <section dir={en?"ltr":"rtl"} lang={locale} className="glass rounded-2xl border p-6 mx-auto max-w-md space-y-4">
    <h2 role="alert" className="text-lg font-bold">{error==="blocked"?t("ماقدرناش نتأكد من بيانات الاشتراك. راجع الحالة قبل ما تكمّل.","We couldn’t verify your subscription. Check its status before continuing."):
        t("العرض مش متاح دلوقتي. راجع حالة اشتراكك.","This offer is unavailable. Check your subscription.")}</h2>
    <ActionButton disabled={busy} variant="outline" onClick={()=>void request("monthView")}>{t("راجع حالة الاشتراك","Check subscription status")}</ActionButton>
    {feedback==="connectionError" && <CouponEntryFeedback id={feedbackId} state={feedback} messages={words.coupon}/>}
  </section>;
  if(!view)return null;
  const flow=words.returnFlow;
  const lessonControl=view.accessUntilMs!==null && <>
    <ActionButton variant="hero" disabled={busy} aria-expanded={!!lesson} aria-controls={lesson?content:undefined}
      onClick={()=>{if(lesson){recheck.current="monthView";setLesson(null)}else void request("monthLesson",view)}}>
      {t("افتح الدرس التجريبي","Open the sample lesson")}
    </ActionButton>
    {lesson && <div id={content} data-testid="example-content" className="space-y-2 rounded-xl border bg-muted/30 p-3 text-sm">
      <h4 className="font-bold">{lesson.title}</h4><p>{lesson.body}</p><p>{lesson.note}</p>
    </div>}
  </>;
  if(!("pricing" in view)){
    const waiting=view.stage==="review";
    const closedRenewal=view.replacementReason==="closed_renewal";
    return <div dir={en?"ltr":"rtl"} lang={locale} style={{background:"var(--gradient-hero)"}}>
      <div className="container mx-auto max-w-2xl space-y-6 px-4 py-8 md:py-12">
        <p className="rounded-xl border bg-muted/30 p-3 text-sm">{t("دي تجربة ببيانات وهمية. مفيش اشتراك حقيقي أو خصم من حسابك.","This is a demo. No actual subscription or charges.")}</p>
        <article className={cardClass+" gap-4"} data-testid="month-card" data-stage={busy?undefined:view.stage} aria-busy={busy}>
          <h2 ref={statusRef} tabIndex={-1} className="text-2xl font-black">{t("اشتراك شهر في مسارات","One month on Masaarat")}</h2>
          <CheckoutReviewStatus id={reviewId} state={waiting?(view.accessUntilMs?"reviewWithAccess":"reviewUnconfirmed"):"idle"} messages={words.review}/>
          {view.accessUntilMs && <p>{t("اشتراكك الحالي مستمر لحد ","Your current access continues until ")}{date(view.accessUntilMs)}</p>}
          {view.invitePending && (waiting || view.stage==="stop_required") && <p>{t("دعوتك المجانية لسه ما اتستخدمتش.","Your free invitation has not been used.")}</p>}
          {lessonControl}
          {waiting && <ActionButton variant="outline" disabled={busy} onClick={()=>void request("monthView")}>{t("راجع حالة الاشتراك","Check subscription status")}</ActionButton>}
          {view.stage==="ended" && <p>{flow.ended}</p>}
          {view.stage==="replace" && <>
            <p>{closedRenewal?flow.ended:flow.replace}</p>
            <ActionButton variant="violet" disabled={busy} onClick={()=>void request("monthChoose",view)}>{view.invitePending?t("راجع الدعوة المجانية","Review the free invitation"):flow.reviewReplacement}</ActionButton>
          </>}
          {view.stage==="blocked_offer" && <>
            <p>{t("العرض مش متاح دلوقتي.","This offer is currently unavailable.")}</p>
            <ActionButton variant="violet" disabled={busy} onClick={onPlans}>{t("ارجع للباقات","Back to plans")}</ActionButton>
          </>}
          {view.stage==="used" && <p>{t("الدعوة دي اتفعّلت قبل كده.","This invitation has already been used.")}</p>}
          {(view.stage==="ended" || view.stage==="blocked_offer") && view.invitePending && <ActionButton variant="violet" disabled={busy} onClick={()=>void request("monthChoose",view)}>{t("راجع الدعوة المجانية","Review the free invitation")}</ActionButton>}
          {view.canReset && !view.invitePending && view.stage!=="replace" && <ActionButton variant="violet" disabled={busy} onClick={()=>void request("monthReset",view)}>{flow.reviewPrice}</ActionButton>}
          {view.stage==="blocked_offer" && !view.invitePending && <ActionButton variant="outline" disabled={busy} onClick={()=>void request("monthView")}>{t("راجع حالة الاشتراك","Check subscription status")}</ActionButton>}
          {view.stage==="stop_required" && <>
            <p>{flow.stopRequired}</p>
            <ActionButton variant="outline" disabled={busy} onClick={()=>void request("monthStop",view)}>{flow.stopRenewal}</ActionButton>
          </>}
        </article>
      </div>
    </div>;
  }
  const v=view, {stage,renewal:r}=v, free=v.amountMinor===0, choosing=stage==="choose";
  const amount=cash(v.amountMinor), price=t(amount+" لشهر واحد",amount+" for one month");
  const day=(ms:number)=>new Intl.DateTimeFormat(en?"en-GB":"ar-EG-u-nu-latn",{timeZone:"Africa/Cairo",dateStyle:"long"}).format(ms);
  const dates=choosing && v.basis==="from_availability" && v.endsAtMs?flow.startsAtActivation+". "+flow.expectedEnd+" "+day(v.endsAtMs)+t(" بتوقيت القاهرة."," Cairo time."):v.startsAtMs && v.endsAtMs?t("من "+date(v.startsAtMs)+" لحد "+date(v.endsAtMs)+" بتوقيت القاهرة.",date(v.startsAtMs)+" to "+date(v.endsAtMs)+" Cairo time."):"";
  const activate=t("فعّل الشهر مجانًا","Activate the free month");
  const choose=t("اختار الشهر","Choose one month");
  const title=stage==="active"?(free?t("الشهر اتفعّل مجانًا","Your free month is active"):t("الدفع اتأكد والدروس اتفتحت","Payment confirmed, lessons are open")):
    stage==="wait"?t("بنتأكد من الدفع","We are checking your payment"):
    stage==="open"?t("عملية الدفع لسه مفتوحة","Your payment is still open"):
    v.invitation?t("دي دعوة ليك لشهر مجاني","You've been invited for a free month"):
    free?t("الكوبون غطّى سعر الشهر كله","Your coupon covers the whole month"):t("راجع سعر الشهر","Review your price");
  const disabled=busy || !!code.length || v.notice==="renewal" || (choosing && !!r?.enabled&&!r.canStop);
  const period=<TimingNote title={stage==="active"?t("مدة اشتراكك","Your subscription period"):t("المدة المتوقعة","Expected period")} description={dates}/>;
  const renew=r?.enabled?<section className="rounded-xl border p-3 space-y-2 text-sm" data-testid="renewal">
    <strong>{t("التجديد التلقائي شغّال","Automatic renewal is on")}</strong>
    <p>{t("قيمة التجديد "+cash(r.amountMinor)+"، وموعده المتوقع "+date(r.dueAtMs)+" بتوقيت القاهرة.","Renewal amount "+cash(r.amountMinor)+", expected on "+date(r.dueAtMs)+" Cairo time.")}</p>
    {choosing && r.canStop && <ActionButton variant="outline" disabled={busy} onClick={()=>void request("monthStop",v)}>{t("وقف التجديد التلقائي","Stop automatic renewal")}</ActionButton>}
  </section>:r?<p>{t("التجديد التلقائي متوقف.","Automatic renewal is off.")}</p>:null;
  const discount=v.discountMinor>0?<div data-testid="discount" className="text-sm space-y-1">
    <p>{t("السعر الأصلي ","Regular price ")}<s>{cash(v.originalMinor)}</s></p>
    <p className="font-semibold">{t("الخصم ","Discount ")}{cash(v.discountMinor)}</p>
  </div>:null;
  return (
    <div dir={en?"ltr":"rtl"} lang={locale} style={{background:"var(--gradient-hero)"}}>
      <div className="container mx-auto max-w-5xl space-y-8 px-4 py-8 md:py-12">
        <header className="mx-auto max-w-2xl space-y-3 text-center">
          <h1 className="text-3xl font-black md:text-4xl">{t("اشتراك شهر في مسارات","One month on Masaarat")}</h1>
          <p className="rounded-xl border bg-muted/30 p-3 text-sm">{t("دي تجربة ببيانات وهمية. مفيش اشتراك حقيقي أو خصم من حسابك.","This is a demo. No actual subscription or charges.")}</p>
        </header>
        <section aria-labelledby={heading} className="mx-auto max-w-2xl">
          <article className={cardClass} data-testid="month-card" data-stage={busy?undefined:stage} aria-busy={busy}>
            <div className="mb-5 flex items-center justify-between gap-2">
              <h2 id={heading} dir="ltr" className="text-2xl font-black">Pro</h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1 text-sm font-semibold">
                <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-primary"/>
                {v.invitation?t("دعوة شخصية","Personal invitation"):t("شهر كامل","One full month")}
              </span>
            </div>
            {discount}
            <p data-testid="net" className="mt-1 mb-5 text-3xl font-black">{price}</p>
            <div className="space-y-3">
              <h3 ref={statusRef} tabIndex={-1} aria-live="polite" className="text-lg font-bold">{title}</h3>
              {v.isReplacement && <p className="text-sm">{flow.replacement}</p>}
              {v.needsConsent && <p className="text-sm">{t("التجديد التلقائي محتاج موافقة جديدة منك.","Automatic renewal needs your consent again.")}</p>}
              {v.invitePending && (stage==="open" || stage==="wait") && <p className="text-sm">{t("ده طلب سابق بالمبلغ اللي فوق. دعوتك المجانية لسه ما اتستخدمتش.","This amount is for an earlier order. Your free invitation is still unused.")}</p>}
              {v.notice && !["replacement","coupon_unavailable"].includes(v.notice) && !(v.notice==="pending" && v.invitePending) && <p role="status" className="text-sm rounded-lg bg-muted p-3">{v.notice==="pending"?
                t("عندك طلب مفتوح. دعوتك لسه محفوظة.","You have an open order. Your invitation hasn’t been used."):
                v.notice==="updated" && choosing && v.invitation && free?t("تفاصيل العرض اتحدّثت، ودعوتك لسه مجانية بالكامل. راجع المدة وفعّل.","The offer changed. Your invitation is still free. Review the dates and activate your month."):
                v.notice==="updated"?t("العرض اتحدّث. راجع التفاصيل ووافق من جديد.","This offer changed. Review the details and confirm again."):
                t("راجع حالة التجديد قبل ما تكمّل.","Check your renewal status before continuing.")}</p>}
              {v.priorUntilMs!==null && stage!=="active" && <p className="text-sm">{t("اشتراكك الحالي مستمر لحد ","Your current access continues until ")}{date(v.priorUntilMs)}</p>}
              {choosing && !v.invitation && (v.discountMinor===0 || feedback!=="idle" || code.length>0?
                <form className="space-y-2" onSubmit={e=>{e.preventDefault();if(code.trim())void request("monthChoose",v,code.trim())}}>
                  <label className="block text-sm font-semibold" htmlFor={coupon}>{t("معاك كوبون؟","Have a coupon?")}</label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input ref={codeRef} id={coupon} aria-describedby={feedbackId} aria-invalid={feedback==="unavailable"} dir="ltr" autoComplete="off" value={code} maxLength={120} disabled={busy}
                      onChange={e=>{setCode(e.target.value);setFeedback("idle")}} spellCheck={false}
                      className="h-11 w-24 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"/>
                    <Button type="submit" variant="outline" className="h-11" disabled={busy||!code.trim()}>{t("طبّق","Apply")}</Button>
                  </div>
                  <CouponEntryFeedback id={feedbackId} state={feedback} messages={words.coupon}/>
                </form>:
                <Button type="button" variant="outline" disabled={busy||!v.canReset} onClick={()=>void request("monthReset",v)}>{t("شيل الكوبون","Remove coupon")}</Button>)}
              {dates && (choosing || stage==="active") && period}
              {renew}
              {choosing && (free?
                <>
                  <p className="text-sm">{t("مش محتاج بطاقة. التفعيل مش هيشغّل تجديد جديد.","No card required. Activation won't start a new renewal.")}</p>
                  <ActionButton variant="violet" disabled={disabled} onClick={()=>void request("monthAccept",v)}>{activate}</ActionButton>
                </>:
                <ActionButton variant="violet" disabled={disabled} onClick={e=>{
                  returnFocusRef.current=e.currentTarget;void request("monthChoose",v);
                }}>{choose}</ActionButton>)}
              {stage==="open" && <ActionButton variant="violet" disabled={disabled} onClick={()=>void request("monthContinue",v)}>{t("كمّل نفس عملية الدفع","Continue the same payment")}</ActionButton>}
              {stage==="wait" && <p>{t("ما تدفعش تاني. هنوضح الميعاد بعد التأكيد.","Please don’t pay again. Dates appear after confirmation.")}</p>}
              {lessonControl}
              {stage==="active" && v.invitePending && <ActionButton variant="outline" disabled={busy} onClick={()=>void request("monthChoose",v)}>{t("راجع الدعوة المجانية","Review the free invitation")}</ActionButton>}
              {stage==="active" && !v.invitation && !v.invitePending &&
                <ActionButton variant="outline" disabled={busy} onClick={()=>void request("monthChoose",v)}>{t("راجع عرض شهر إضافي","Review another month")}</ActionButton>}
            </div>
          </article>
        </section>
        {!free && (stage==="wait" || (stage==="active" && v.canReplay)) && <section className="mx-auto max-w-2xl space-y-3 border-t pt-5">
          <h3 className="text-sm font-semibold">{t("أدوات التجربة فقط","Demo controls only")}</h3>
          {stage==="wait" ? <ActionButton variant="outline" disabled={disabled} onClick={()=>void request("monthConfirm",v)}>
            {t("مثّل اكتمال التحقق وفتح الدروس","Simulate verification completing and lessons opening")}
          </ActionButton>:<ActionButton variant="outline" disabled={disabled} onClick={()=>void request("monthRepeat",v)}>
            {t("ابعت نفس التأكيد تاني","Send the same confirmation again")}
          </ActionButton>}
          {v.repeated && <p role="status">{t("وصل نفس التأكيد تاني. مدة الاشتراك زي ما هي، من غير أيام زيادة.","The same confirmation arrived again. The period is unchanged, with no extra days.")}</p>}
        </section>}
      </div>
      {choosing && !free && <CheckoutStep
        title={t("Pro، شهر واحد","Pro, one month")}
        summary={<span className="font-semibold">{t("هتدفع "+amount+" مرة واحدة، لشهر واحد.","You will pay "+amount+" once, for one month.")}</span>}
        open={dialog} onOpenChange={setDialog} busy={busy} disabled={busy}
        locale={locale} trigger={choose} hideTrigger returnFocusRef={returnFocusRef}>
        {discount}{period}{renew}
        <p className="text-sm">{t("الدفع تجريبي. مش هيتخصم منك حاجة.","Test payment only. You won't be charged.")}</p>
        <ActionButton variant="violet" disabled={disabled} onClick={()=>void request("monthAccept",v)}>
          {t("موافق، ادفع "+amount+" تجريبيًا","Agree and make a test payment of "+amount)}
        </ActionButton>
      </CheckoutStep>}
    </div>
  );
}
