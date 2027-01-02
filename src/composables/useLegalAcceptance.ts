import { onScopeDispose, ref } from "vue";
import {
  acceptLegalDocuments,
  fetchPendingLegalDocuments,
  RecheckAcceptance,
  type LegalSession,
  type Signatory,
} from "../services/legalAcceptanceService";

// A keyed gate owns one session. Only an explicit empty status can release it.
export const useLegalAcceptance = (session: LegalSession, onClear: () => void) => {
  const pending = ref<Awaited<ReturnType<typeof fetchPendingLegalDocuments>>>([]);
  const isLoading = ref(false);
  const isSubmitting = ref(false);
  const errorMessage = ref("");
  let active = true;
  onScopeDispose(() => { active = false; });

  const refresh = async () => {
    if (!active || isLoading.value || isSubmitting.value) return;
    isLoading.value = true;
    errorMessage.value = "";
    pending.value = [];
    try {
      const documents = await fetchPendingLegalDocuments(session);
      if (!active) return;
      pending.value = documents;
      if (!documents.length) onClear();
    } catch (error) {
      errorMessage.value = error instanceof Error ? error.message : "Unable to load legal documents.";
    } finally {
      isLoading.value = false;
    }
  };

  const accept = async (signatory?: Signatory) => {
    if (!active || !pending.value.length || isSubmitting.value || isLoading.value) return;
    isSubmitting.value = true;
    errorMessage.value = "";
    let recheckMessage = "";
    try {
      await acceptLegalDocuments(session, pending.value, signatory);
    } catch (error) {
      if (error instanceof RecheckAcceptance) {
        recheckMessage = error.message;
      } else {
        errorMessage.value = error instanceof Error ? error.message : "Unable to record your acceptance.";
        return;
      }
    } finally {
      isSubmitting.value = false;
    }
    await refresh();
    if (active && pending.value.length) errorMessage.value = recheckMessage;
  };

  return { pending, isLoading, isSubmitting, errorMessage, refresh, accept };
};
