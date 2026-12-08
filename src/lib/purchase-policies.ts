import type { SupportedLocale } from "@/lib/locale/types";

export type PurchasePolicy = "exchange" | "refund";

const ar = {
  exchange: {
    title: "سياسة الاستبدال",
    intro: "يمكنك طلب تصحيح المنهج أو الباقة التي اخترتها عند الشراء، أو تصحيح المحتوى الذي أُتيح لك إذا اختلف عن طلبك.",
    sections: [
      ["إذا اخترت منهجًا أو باقة بالخطأ", "أرسل اسم ما اشتريته واسم المنهج أو الباقة التي تقصدها. في الحالات التي تجيز فيها المادة ٣٨ من قانون حماية المستهلك ولائحته التنفيذية تصحيح الطلب الإلكتروني، تكون المهلة سبعة أيام عمل من قبول التعاقد، ما لم يُتفق على مدة أطول. من الشروط التي تؤثر في هذا الحق ما إذا كنت قد تسلّمت المنتج بالفعل."],
      ["إذا فُتح لك منهج مختلف أو كانت الخدمة ناقصة", "أوضح ما يظهر في حسابك وما ورد في تأكيد الشراء. بحسب طبيعة العيب وأحكام المادة ٢٥، قد تستحق إتاحة الخدمة المتفق عليها مجددًا، أو ردّ ثمنها، أو ردّ مبلغ يعوّض النقص فيها."],
    ],
    request: "اذكر بريد الحساب وتاريخ الشراء ورقم الطلب إن كان متاحًا، وحدّد التغيير المطلوب.",
  },
  refund: {
    title: "سياسة الاسترداد",
    intro: "تسري هذه السياسة على المبالغ المدفوعة مقابل الاشتراكات والمناهج الرقمية وأرصدة الأسئلة في مسارات.",
    sections: [
      ["متى تطلب استرداد المبلغ؟", "تواصل معنا إذا خُصم منك مبلغ مرتين، أو دفعت ولم تحصل على الخدمة المتفق عليها، أو كانت الخدمة معيبة أو ناقصة. في حالة العيب أو النقص، تقرر المادة ٢٥ إعادة تقديم الخدمة أو ردّ ثمنها أو مبلغ يعوّض النقص، بحسب الحالة."],
      ["العدول عن الشراء الإلكتروني", "تخضع طلبات العدول للمادتين ٤٠ و٤١ من قانون حماية المستهلك. عند انطباق حق العدول، يُردّ المبلغ بطريقة الدفع الأصلية إلا إذا اتفقنا معك على وسيلة أخرى. وتحدد المادة ٤٠ لردّ مقابل الخدمة في هذه الحالة مهلة أقصاها سبعة أيام من تاريخ التعاقد. يسقط حق العدول إذا انتفعت بالخدمة بالكامل خلال المهلة القانونية. وتظل حقوقك المتعلقة بعيب الخدمة قائمة."],
      ["إيقاف تجديد الاشتراك", "إلغاء التجديد يوقف الخصم للفترة التالية، ويستمر الوصول حتى نهاية الفترة المدفوعة. لطلب ردّ دفعة سابقة، أرسل تفاصيل تلك الدفعة للدعم."],
    ],
    request: "اذكر بريد الحساب وتاريخ الدفع والمبلغ والعملة ومرجع العملية إن توفر، وصف سبب الطلب. يكفينا مرجع الدفع، فلا ترسل رقم البطاقة أو رمز الأمان.",
  },
  requestTitle: "كيف تقدّم طلبك؟",
  contact: "نموذج التواصل",
  rights: "تطبّق مسارات قانون حماية المستهلك المصري رقم ١٨١ لسنة ٢٠١٨ ولائحته التنفيذية مع مراعاة أي حقوق إلزامية أخرى تنطبق على الشراء. يمكنك أيضًا تقديم شكوى مباشرة إلى جهاز حماية المستهلك.",
  law: "تشريعات حماية المستهلك",
  complaint: "تقديم شكوى للجهاز",
};
const en: typeof ar = {
  exchange: {
    title: "Exchange policy",
    intro: "You can request a correction if you selected the wrong course or plan, or if the content made available to you differs from your order.",
    sections: [
      ["If you chose the wrong course or plan", "Tell us what you bought and which course or plan you intended to choose. Where Article 38 of the Egyptian Consumer Protection Law and its implementing regulations allow an online order to be corrected, the period is seven working days from acceptance, unless a longer period was agreed. Eligibility depends in part on whether you have already received the product."],
      ["If you received different or incomplete access", "Tell us what appears in your account and what your order confirmation shows. Depending on the deficiency, Article 25 provides for supplying the agreed service again, refunding the price, or refunding an amount that makes up for the shortfall."],
    ],
    request: "Include your account email, purchase date, order reference if available, and the change you are requesting.",
  },
  refund: {
    title: "Refund policy",
    intro: "This policy covers payments for Masaarat subscriptions, digital courses and question credits.",
    sections: [
      ["When to request a refund", "Contact us if you were charged twice, paid for access you did not receive, or received a defective or incomplete service. Under Article 25, remedies for a deficient service include supplying it again, refunding the price or refunding an amount that covers the shortfall, as appropriate."],
      ["Withdrawing from an online purchase", "Articles 40 and 41 of the Egyptian Consumer Protection Law govern withdrawal. When a statutory withdrawal applies, we refund the original payment method unless you agree to another method. For services covered by this rule, Article 40 sets a refund deadline of seven days from the contract date. The withdrawal right lapses if you have used the service in full within the statutory period. Your rights concerning defective service still apply."],
      ["Stopping a subscription renewal", "Canceling renewal stops the next charge. You retain access through the end of the paid period. To request a refund of an earlier payment, contact support about that payment."],
    ],
    request: "Include your account email, payment date, amount, currency, payment reference if available, and reason for the request. A payment reference is enough. Please omit card numbers and security codes.",
  },
  requestTitle: "How to make a request",
  contact: "Contact form",
  rights: "Masaarat applies Egyptian Consumer Protection Law No. 181 of 2018 and its implementing regulations, together with any other mandatory rights that apply to your purchase. You may also complain directly to the Egyptian Consumer Protection Agency.",
  law: "Consumer protection legislation",
  complaint: "File a complaint with the agency",
};
export function purchasePolicies(locale: SupportedLocale) {
  return locale === "en" ? en : ar;
}
