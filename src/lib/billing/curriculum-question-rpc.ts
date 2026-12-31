import type { QuestionRpc } from "../../../supabase/functions/_shared/assistant-question-contract";

// Only the admitted curriculum adapter uses this route. Consent checks stay native.
export function curriculumQuestionRpc(call: QuestionRpc): QuestionRpc {
  return (name, args) => {
    switch (name) {
      case "reserve_assistant_question":
      case "assistant_question_provider_attempt":
      case "settle_assistant_question":
      case "assistant_question_delivery":
        return call("package_" + name, args);
      case "kids_ai_consent_context":
        return call(name, args);
      default:
        throw new Error("Unexpected question operation");
    }
  };
}
