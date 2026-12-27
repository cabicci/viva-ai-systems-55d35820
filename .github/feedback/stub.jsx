import React from "react";
const q = new URLSearchParams(location.search);
const locale = q.get("lang");
const fail = async () => {
 window.attempts = (window.attempts||0)+1;
 const code = q.get("kind")==="unknown" ? "unknown" : "over_email_send_rate_limit";
 return {data:null,error:{status:code==="unknown"?500:429,code,message:"Synthetic diagnostic 119"}};
};
export const supabase={auth:{signUp:fail,resetPasswordForEmail:fail,updateUser:fail,
  onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),
  getSession:async()=>({data:{session:{user:{id:"synthetic"}}}})}};
export const useLocale=()=>({locale,dir:document.dir});
export const useLocaleLinkSearch=()=>()=>({locale});
export const createFileRoute=()=>options=>({options,useSearch:()=>({locale})});
export const useLocation=({select})=>select({state:{}});
export const useNavigate=()=>()=>{throw Error("unexpected navigation")};
export const Link=React.forwardRef(({to,search,state,...props},ref)=><a href={to} ref={ref} {...props}/>);
export const LanguageSelector=()=> <span>{locale}</span>;
export const getLineCopy=()=>({shared:"Masaarat",platformIntro:""});
export const parseRecoveryIntentSearch=()=>({locale});
export const parseAuthIntentSearch=parseRecoveryIntentSearch;
export const authReturnNavigation=()=>({});
export const recoveryRedirectUrl=()=>location.origin+"/reset-password";
export const kidsSignupRedirect=recoveryRedirectUrl;
export const resolveRouteHeadLocale=async()=>locale;
export const buildLocalizedPublicMeta=()=>({});
export const rememberPendingRegistration=()=>{};
