import { act, renderHook, waitFor } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { describe, expect, it, vi, type Mock } from "vitest";

import { EMPTY_PROFILE_FORM_VALUES, type ProfileFormValues } from "@/lib/profile-schema";

vi.mock("@/lib/messaging", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/messaging")>();
  return {
    ...actual,
    scanTabPage: vi.fn(async () => ({
      fields: [],
      jobDescription: "",
      pageTitle: "Apply",
      siteUrl: "https://example.com/apply",
      ats: "generic",
    })),
    getTab: vi.fn(async (tabId: number) => ({
      id: tabId,
      url: "https://example.com/apply",
    })),
    getActiveTab: vi.fn(async () => ({ id: 1, url: "https://example.com/apply" })),
    rememberAnswers: vi.fn(async () => ({
      success: true,
      remembered: 0,
      skipped: 0,
    })),
    applyFieldValue: vi.fn(async () => ({ success: true })),
    highlightFieldOnPage: vi.fn(async () => ({ success: true })),
    sendRuntimeMessage: vi.fn(async () => ({ success: false })),
  };
});

vi.mock("@/lib/storage", async () => {
  const { DEFAULT_APP_STATE } = await import("@/lib/types");
  return {
    getStorageState: vi.fn(async () => structuredClone(DEFAULT_APP_STATE)),
    subscribeStorageState: vi.fn(() => () => {}),
    updateStorageState: vi.fn(async (mutator: (state: unknown) => unknown) =>
      mutator(structuredClone(DEFAULT_APP_STATE)),
    ),
  };
});

vi.mock("@/lib/review-session", () => ({
  loadReviewSession: vi.fn(async () => null),
  saveReviewSession: vi.fn(async () => {}),
  subscribeReviewSession: vi.fn(() => () => {}),
}));

const { useAutofillFlow } = await import("./use-autofill-flow");
const messaging = await import("@/lib/messaging");

function renderFlow() {
  return renderHook(() => {
    const form = useForm<ProfileFormValues>({
      defaultValues: EMPTY_PROFILE_FORM_VALUES,
    });
    const flow = useAutofillFlow(form, 1, true, "https://example.com/apply");
    return { form, flow };
  });
}

describe("useAutofillFlow AI confirmation", () => {
  it("asks for confirmation before an AI analysis sends page data", async () => {
    const { result } = renderFlow();
    await waitFor(() => expect(result.current.flow.isHydrated).toBe(true));
    (messaging.scanTabPage as Mock).mockClear();

    await act(async () => {
      await result.current.flow.analyzeCurrentForm("ai-empty");
    });

    expect(result.current.flow.pendingAiConfirmation).toBe("ai-empty");
    expect(messaging.scanTabPage).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.flow.confirmAiSend();
    });

    expect(result.current.flow.pendingAiConfirmation).toBeNull();
    expect(messaging.scanTabPage).toHaveBeenCalledTimes(1);
  });

  it("runs the memory analysis without confirmation", async () => {
    const { result } = renderFlow();
    await waitFor(() => expect(result.current.flow.isHydrated).toBe(true));
    (messaging.scanTabPage as Mock).mockClear();

    await act(async () => {
      await result.current.flow.analyzeCurrentForm("memory");
    });

    expect(result.current.flow.pendingAiConfirmation).toBeNull();
    expect(messaging.scanTabPage).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending AI send", async () => {
    const { result } = renderFlow();
    await waitFor(() => expect(result.current.flow.isHydrated).toBe(true));
    (messaging.scanTabPage as Mock).mockClear();

    await act(async () => {
      await result.current.flow.analyzeCurrentForm("ai-full");
    });
    act(() => {
      result.current.flow.cancelAiSend();
    });

    expect(result.current.flow.pendingAiConfirmation).toBeNull();
    expect(messaging.scanTabPage).not.toHaveBeenCalled();
  });
});
