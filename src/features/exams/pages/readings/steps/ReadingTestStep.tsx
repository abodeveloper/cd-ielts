import { Tabs } from "@/components/ui/tabs";
import ContentPanel from "@/features/exams/components/ContentPanel";
import HtmlModeExamView from "@/features/exams/components/HtmlModeExamShell";
import PartInfo from "@/features/exams/components/PartInfo";
import TestHeader from "@/features/exams/components/TestHeader";
import TestNavigation from "@/features/exams/components/TestNavigation";
import { usePreventPageLeave } from "@/features/exams/hooks/usePreventPageLeave";
import { useReadingForm } from "@/features/exams/hooks/useReadingForm";
import useTestLogic from "@/features/exams/hooks/useTestLogic";
import { ReadingPart } from "@/features/exams/types";
import {
  buildReadingHtmlPayloadOrdered,
  HtmlAnswerMap,
} from "@/features/exams/utils/html-mode";
import ErrorMessage from "@/shared/components/atoms/error-message/ErrorMessage";
import LoadingSpinner from "@/shared/components/atoms/loading-spinner/LoadingSpinner";
import { TestType } from "@/shared/enums/test-type.enum";
import { toastService } from "@/lib/toastService";
import { get } from "lodash";
import { FormProvider } from "react-hook-form";
import { useParams } from "react-router-dom";

interface StepProps {
  onNext?: (data: any) => void;
}

const ReadingTestStep = ({ onNext }: StepProps) => {
  const { id } = useParams();
  const { form, onSubmit, query, readingMutation, finish } = useReadingForm(id, onNext);

  const parts: ReadingPart[] = get(query, "data.reading_parts", []);
  const answer_time = get(query, "data.answer_time", null);
  const isHtmlMode = get(query, "data.is_html_mode") === true;

  const {
    timeLeft,
    formatTime,
    activeTab,
    setActiveTab,
    currentTabIndex,
    handlePrevious,
    handleNext,
    isTestFinished,
  } = useTestLogic<ReadingPart>(
    isHtmlMode ? null : answer_time,
    parts,
    form.handleSubmit(onSubmit),
    true, // startTimer
    finish // Vaqt tugaganda keyingi testga o'tkazish uchun
  );

  // Prevent page leave when test is not finished
  usePreventPageLeave(!isHtmlMode && !isTestFinished);

  const activePart = parts.find((part) => `tab-${part.id}` === activeTab);

  if (query.isLoading) return <LoadingSpinner message="Loading test data..." />;
  if (query.isError)
    return (
      <ErrorMessage
        title="Failed to Load Test"
        message="An error occurred while loading the test. Please try again later."
      />
    );

  // Optional HTML mode: iframe + existing reading-answers API (not /api/html-tests)
  if (isHtmlMode) {
    const stubPart = parts[0];
    if (!stubPart?.id) {
      return (
        <ErrorMessage
          title="HTML mode misconfigured"
          message="Reading HTML mode requires a stub reading part id from the material response."
        />
      );
    }

    const fallbackQuestionNumbers = (stubPart.question_numbers || []).map(
      (q) => q.question_number
    );

    const handleHtmlSubmit = (answers: HtmlAnswerMap) => {
      const payload = buildReadingHtmlPayloadOrdered(
        stubPart.id,
        answers,
        fallbackQuestionNumbers
      );
      if (payload.length === 0) {
        toastService.error("No answers found to submit.");
        return;
      }
      readingMutation.mutate(payload);
    };

    return (
      <HtmlModeExamView
        skill="reading"
        testType={TestType.READING}
        materialType={String(get(query, "data.material.test_type", "Mock"))}
        htmlFileUrl={get(query, "data.html_file")}
        answerTime={typeof answer_time === "number" ? answer_time : null}
        isSubmitting={readingMutation.isPending}
        submitFailed={readingMutation.isError && !readingMutation.isPending}
        onSubmitReadingListening={handleHtmlSubmit}
      />
    );
  }

  if (query.data?.reading_parts.length === 0)
    return (
      <ErrorMessage
        title="Failed to load test"
        message="An error occurred while loading the test questions. Please try again later."
      />
    );

  return (
    <FormProvider {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="min-h-screen">
        <div className="sticky top-0 z-50 bg-primary-foreground space-y-1">
          <TestHeader
            timeLeft={timeLeft}
            formatTime={formatTime}
            testType={TestType.READING}
            type={get(query, "data.material.test_type", "Mock")}
          />
          <PartInfo activePart={activePart} testType={TestType.READING} />
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <ContentPanel
            data={parts}
            activeTab={activeTab}
            testType={TestType.READING}
            form={form}
            testId={id}
          />
          <TestNavigation
            data={parts}
            form={form}
            testType={TestType.READING}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            currentTabIndex={currentTabIndex}
            handlePrevious={handlePrevious}
            handleNext={handleNext}
            onSubmit={form.handleSubmit(onSubmit)}
            isTestFinished={isTestFinished}
            isLoading={readingMutation.isPending}
          />
        </Tabs>
      </form>
    </FormProvider>
  );
};

export default ReadingTestStep;
