import { Button } from "@/components/ui/button";
import TestHeader from "@/features/exams/components/TestHeader";
import { usePreventPageLeave } from "@/features/exams/hooks/usePreventPageLeave";
import {
  fetchMaterialHtmlFile,
  HtmlAnswerMap,
  HtmlWritingPartsMap,
  normalizeAnswerMap,
  normalizeWritingParts,
  scrapeHtmlAnswerMap,
  scrapeHtmlWritingParts,
  withHtmlAnswerBridge,
  withHtmlAudioGate,
} from "@/features/exams/utils/html-mode";
import { toastService } from "@/lib/toastService";
import ErrorMessage from "@/shared/components/atoms/error-message/ErrorMessage";
import LoadingSpinner from "@/shared/components/atoms/loading-spinner/LoadingSpinner";
import { Role } from "@/shared/enums/role.enum";
import { TestType } from "@/shared/enums/test-type.enum";
import { useAuthStore } from "@/store/auth-store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type HtmlModeSkill = "reading" | "listening" | "writing";

interface HtmlModeExamViewProps {
  skill: HtmlModeSkill;
  testType: TestType;
  materialType?: string;
  htmlFileUrl: string | null | undefined;
  answerTime: number | null;
  isSubmitting?: boolean;
  /** When true after a failed submit, unlock Submit for another attempt. */
  submitFailed?: boolean;
  onSubmitReadingListening?: (answers: HtmlAnswerMap) => void;
  onSubmitWriting?: (parts: HtmlWritingPartsMap) => void;
}

const clearTimeouts = (ids: number[]) =>
  ids.forEach((id) => window.clearTimeout(id));

type HtmlAudioGateWindow = Window & {
  __cdAllowPlay?: boolean;
  __cdLockPause?: boolean;
  __cdActiveAudio?: HTMLAudioElement | null;
  __cdAudioList?: HTMLAudioElement[];
};

const getHtmlAudioGate = (
  iframe: HTMLIFrameElement | null
): HtmlAudioGateWindow | null =>
  (iframe?.contentWindow as HtmlAudioGateWindow | null | undefined) ?? null;

const getHtmlAudios = (iframe: HTMLIFrameElement | null): HTMLAudioElement[] => {
  try {
    const list = [...(getHtmlAudioGate(iframe)?.__cdAudioList || [])];
    iframe?.contentDocument?.querySelectorAll("audio").forEach((el) => {
      if (!list.includes(el)) list.push(el);
    });
    return list;
  } catch {
    return [];
  }
};

const formatTime = (seconds: number) =>
  `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;

const waitForPostedAnswers = (
  timeoutMs: number
): Promise<HtmlAnswerMap | null> =>
  new Promise((resolve) => {
    let done = false;
    const timer = window.setTimeout(() => {
      if (done) return;
      done = true;
      window.removeEventListener("message", onMessage);
      resolve(null);
    }, timeoutMs);

    const onMessage = (event: MessageEvent) => {
      if (event.data?.source !== "cd-html-test") return;
      const answers = normalizeAnswerMap(event.data.answers);
      if (!answers) return;
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(answers);
    };

    window.addEventListener("message", onMessage);
  });

const waitForPostedWriting = (
  timeoutMs: number
): Promise<HtmlWritingPartsMap | null> =>
  new Promise((resolve) => {
    let done = false;
    const timer = window.setTimeout(() => {
      if (done) return;
      done = true;
      window.removeEventListener("message", onMessage);
      resolve(null);
    }, timeoutMs);

    const onMessage = (event: MessageEvent) => {
      if (event.data?.source !== "cd-html-test") return;
      const parts = normalizeWritingParts(event.data.parts);
      if (!parts) return;
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(parts);
    };

    window.addEventListener("message", onMessage);
  });

/**
 * Optional HTML-mode shell for Mock/Thematic materials with is_html_mode.
 * Renders uploaded HTML via srcDoc and submits through existing answer APIs
 * (wired by parent) — never /api/html-tests score-only flow.
 */
export default function HtmlModeExamView({
  skill,
  testType,
  materialType = "Mock",
  htmlFileUrl,
  answerTime,
  isSubmitting = false,
  submitFailed = false,
  onSubmitReadingListening,
  onSubmitWriting,
}: HtmlModeExamViewProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const hasSubmittedRef = useRef(false);
  const postedAnswersRef = useRef<HtmlAnswerMap>({});
  const postedWritingRef = useRef<HtmlWritingPartsMap>({});
  const endTimeRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioPlayingRef = useRef(false);
  const audioStartTimersRef = useRef<number[]>([]);
  const isThematicListening =
    skill === "listening" && String(materialType).toLowerCase() === "thematic";
  const htmlAudioRef = useRef<HTMLAudioElement | null>(null);
  const htmlAudioPollRef = useRef<number | null>(null);
  const htmlVolumeRef = useRef<number | null>(null);
  const userHasStartedRef = useRef(false);
  const isPausedRef = useRef(true);
  const [, setHtmlAudio] = useState<HTMLAudioElement | null>(null);
  const [isPaused, setIsPaused] = useState(true);
  const [userHasStarted, setUserHasStarted] = useState(false);
  const [studentHasStarted, setStudentHasStarted] = useState(false);
  const [isHtmlAudioPlaying, setIsHtmlAudioPlaying] = useState(false);

  const [html, setHtml] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoadingHtml, setIsLoadingHtml] = useState(true);
  const [timeLeft, setTimeLeft] = useState<number>(answerTime ?? 0);
  const [isTestFinished, setIsTestFinished] = useState(false);

  usePreventPageLeave(!isTestFinished);

  useEffect(() => {
    if (submitFailed) {
      hasSubmittedRef.current = false;
      setIsTestFinished(false);
    }
  }, [submitFailed]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!htmlFileUrl) {
        setLoadError("HTML file URL is missing for this material.");
        setIsLoadingHtml(false);
        return;
      }
      setIsLoadingHtml(true);
      setLoadError(null);
      try {
        const text = await fetchMaterialHtmlFile(htmlFileUrl);
        if (!cancelled) {
          setHtml(text);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : "Failed to load HTML file."
          );
        }
      } finally {
        if (!cancelled) setIsLoadingHtml(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [htmlFileUrl]);

  const srcDocHtml = useMemo(() => {
    if (typeof html !== "string") return "";
    const withBridge = withHtmlAnswerBridge(html);
    return isThematicListening ? withHtmlAudioGate(withBridge) : withBridge;
  }, [html, isThematicListening]);

  const unlockSubmit = () => {
    hasSubmittedRef.current = false;
    setIsTestFinished(false);
  };

  const collectAndSubmit = useCallback(async () => {
    if (hasSubmittedRef.current || isSubmitting) return;
    hasSubmittedRef.current = true;
    setIsTestFinished(true);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const iframe = iframeRef.current;
    const doc =
      iframe?.contentDocument ||
      iframe?.contentWindow?.document ||
      null;
    const win = iframe?.contentWindow || null;

    try {
      if (skill === "writing") {
        const waitPromise = waitForPostedWriting(400);
        try {
          win?.postMessage(
            { source: "cd-html-host", type: "collect-writing" },
            "*"
          );
        } catch {
          // ignore
        }
        const posted = await waitPromise;
        const scraped = doc ? scrapeHtmlWritingParts(doc) : {};
        const parts: HtmlWritingPartsMap = {
          1:
            posted?.[1] ||
            scraped[1] ||
            postedWritingRef.current[1] ||
            "",
          2:
            posted?.[2] ||
            scraped[2] ||
            postedWritingRef.current[2] ||
            "",
        };
        if (!String(parts[1] || "").trim() && !String(parts[2] || "").trim()) {
          toastService.error(
            "Could not read writing text from the HTML. Type your answers, then Submit again."
          );
          unlockSubmit();
          return;
        }
        onSubmitWriting?.(parts);
        return;
      }

      const waitPromise = waitForPostedAnswers(400);
      try {
        win?.postMessage(
          { source: "cd-html-host", type: "collect-answers" },
          "*"
        );
      } catch {
        // ignore
      }
      const posted = await waitPromise;
      const scraped = doc ? scrapeHtmlAnswerMap(doc) : {};

      const merged: HtmlAnswerMap = {
        ...postedAnswersRef.current,
        ...(posted || {}),
        ...scraped,
      };

      // Keep non-empty values from earlier postMessage if scrape blanked them
      Object.entries(postedAnswersRef.current).forEach(([k, v]) => {
        if (v && !String(merged[k] || "").trim()) {
          merged[k] = v;
        }
      });
      if (posted) {
        Object.entries(posted).forEach(([k, v]) => {
          if (v && !String(merged[k] || "").trim()) {
            merged[k] = v;
          }
        });
      }

      const hasAny = Object.values(merged).some((v) => String(v || "").trim() !== "");
      if (!hasAny) {
        toastService.error(
          "Could not read answers from the HTML. Fill the inputs, then Submit again."
        );
        unlockSubmit();
        return;
      }

      onSubmitReadingListening?.(merged);
    } catch (err) {
      console.error(err);
      toastService.error("Failed to collect answers from the HTML test.");
      unlockSubmit();
    }
  }, [skill, isSubmitting, onSubmitReadingListening, onSubmitWriting]);

  // Timer (same UX moment as classic: submit on 0)
  useEffect(() => {
    if (answerTime === null || answerTime <= 0 || isTestFinished) {
      return;
    }
    endTimeRef.current = Date.now() + answerTime * 1000;
    setTimeLeft(answerTime);

    const tick = () => {
      if (endTimeRef.current === null) return;
      const secondsLeft = Math.max(
        0,
        Math.round((endTimeRef.current - Date.now()) / 1000)
      );
      setTimeLeft(secondsLeft);
      if (secondsLeft === 0 && !hasSubmittedRef.current) {
        toastService.error("The time limit has expired.");
        void collectAndSubmit();
      }
    };

    tick();
    timerRef.current = setInterval(tick, 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [answerTime, isTestFinished, collectAndSubmit]);

  // Optional live postMessage from HTML authors (accumulate while answering)
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.source !== "cd-html-test") return;

      const answers = normalizeAnswerMap(event.data.answers);
      if (answers) {
        postedAnswersRef.current = {
          ...postedAnswersRef.current,
          ...answers,
        };
      }

      const parts = normalizeWritingParts(event.data.parts);
      if (parts) {
        postedWritingRef.current = {
          ...postedWritingRef.current,
          ...parts,
        };
      }

      if (event.data.submit === true || event.data.action === "submit") {
        void collectAndSubmit();
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [collectAndSubmit]);

  useEffect(() => {
    if (skill !== "listening") return;

    const onAudioState = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (
        event.data?.source === "cd-html-test" &&
        event.data.type === "audio-state" &&
        event.data.playing === true
      ) {
        audioPlayingRef.current = true;
        clearTimeouts(audioStartTimersRef.current);
        audioStartTimersRef.current = [];
      }
    };

    window.addEventListener("message", onAudioState);
    return () => {
      window.removeEventListener("message", onAudioState);
      clearTimeouts(audioStartTimersRef.current);
      audioStartTimersRef.current = [];
    };
  }, [skill]);

  useEffect(
    () => () => {
      if (htmlAudioPollRef.current !== null) {
        window.clearInterval(htmlAudioPollRef.current);
        htmlAudioPollRef.current = null;
      }
    },
    []
  );

  const startHtmlAudioPoll = () => {
    if (htmlAudioPollRef.current !== null) {
      window.clearInterval(htmlAudioPollRef.current);
    }
    htmlAudioPollRef.current = window.setInterval(() => {
      const iframe = iframeRef.current;
      const audios = getHtmlAudios(iframe);
      const volume = htmlVolumeRef.current;
      if (volume !== null) {
        audios.forEach((audio) => {
          if (audio.volume !== volume) audio.volume = volume;
        });
      }
      if (!userHasStartedRef.current || isPausedRef.current) {
        audios.forEach((audio) => {
          if (!audio.paused) audio.pause();
        });
        try {
          const overlay = iframe?.contentDocument?.getElementById("audio-gate");
          if (overlay) {
            overlay.classList.remove("show");
            overlay.style.setProperty("display", "none", "important");
          }
        } catch {
          // ignore
        }
      }
      const active =
        audios.find((audio) => !audio.paused && !audio.ended) ||
        getHtmlAudioGate(iframe)?.__cdActiveAudio ||
        audios[0] ||
        null;
      if (active !== htmlAudioRef.current) {
        htmlAudioRef.current = active;
        setHtmlAudio(active);
      }
      setIsHtmlAudioPlaying(
        audios.some((audio) => !audio.paused && !audio.ended)
      );
    }, 300);
  };

  const handleHtmlVolumeChange = (value: number) => {
    htmlVolumeRef.current = value;
    getHtmlAudios(iframeRef.current).forEach((audio) => {
      audio.volume = value;
    });
  };

  const handleHtmlPauseToggle = () => {
    const iframe = iframeRef.current;
    const gate = getHtmlAudioGate(iframe);
    const audio = htmlAudioRef.current || getHtmlAudios(iframe)[0] || null;
    const { user } = useAuthStore.getState();

    if (isPaused) {
      if (gate) {
        gate.__cdAllowPlay = true;
        gate.__cdLockPause = user?.role === Role.STUDENT;
      }
      iframe?.contentWindow?.postMessage(
        { source: "cd-html-host", type: "start-audio" },
        "*"
      );
      if (audio) {
        audio.play().catch((error) => {
          console.error("HTML audio play error:", error);
        });
      }
      isPausedRef.current = false;
      userHasStartedRef.current = true;
      setIsPaused(false);
      setUserHasStarted(true);
      if (user?.role === Role.STUDENT) {
        setStudentHasStarted(true);
      }
    } else if (user?.role === Role.TEACHER || !studentHasStarted) {
      if (gate) {
        gate.__cdAllowPlay = false;
        gate.__cdLockPause = false;
      }
      audio?.pause();
      isPausedRef.current = true;
      setIsPaused(true);
    }
  };

  const handleIframeLoad = () => {
    if (skill !== "listening") return;
    if (isThematicListening) {
      startHtmlAudioPoll();
      return;
    }

    clearTimeouts(audioStartTimersRef.current);
    audioPlayingRef.current = false;
    audioStartTimersRef.current = [300, 1200, 2500].map((delay) =>
      window.setTimeout(() => {
        if (audioPlayingRef.current) return;
        iframeRef.current?.contentWindow?.postMessage(
          { source: "cd-html-host", type: "start-audio" },
          "*"
        );
      }, delay)
    );
  };

  if (isLoadingHtml) {
    return <LoadingSpinner message="Loading HTML test..." />;
  }

  if (loadError || !srcDocHtml) {
    return (
      <ErrorMessage
        title="Failed to Load HTML Test"
        message={loadError || "HTML content is unavailable."}
      />
    );
  }

  return (
    <div className="h-screen flex flex-col bg-background">
      <div className="shrink-0 z-50 bg-primary-foreground space-y-1">
        <TestHeader
          timeLeft={timeLeft}
          formatTime={formatTime}
          testType={testType}
          type={
            String(materialType).toLowerCase() === "thematic"
              ? "Thematic"
              : "Mock"
          }
          audioRef={isThematicListening ? htmlAudioRef : undefined}
          handleVolumeChange={
            isThematicListening ? handleHtmlVolumeChange : undefined
          }
          handlePauseToggle={
            isThematicListening ? handleHtmlPauseToggle : undefined
          }
          isPaused={isThematicListening ? isPaused : undefined}
          studentHasStarted={
            isThematicListening ? studentHasStarted : undefined
          }
          userHasStarted={isThematicListening ? userHasStarted : undefined}
          isAudioPlaying={
            isThematicListening ? isHtmlAudioPlaying : undefined
          }
        />
        <div className="flex items-center justify-end gap-3 px-4 py-2 border-b">
          <Button
            type="button"
            onClick={() => void collectAndSubmit()}
            disabled={isSubmitting || isTestFinished}
          >
            {isSubmitting ? "Submitting..." : "Submit"}
          </Button>
        </div>
      </div>

      <iframe
        ref={iframeRef}
        title={`${skill} HTML test`}
        sandbox="allow-scripts allow-forms allow-popups allow-same-origin"
        allow="autoplay; fullscreen; encrypted-media"
        srcDoc={srcDocHtml}
        onLoad={handleIframeLoad}
        className="w-full flex-1 min-h-0 border-0"
      />
    </div>
  );
}
