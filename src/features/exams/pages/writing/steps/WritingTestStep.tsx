import { Tabs } from "@/components/ui/tabs";
import ContentPanel from "@/features/exams/components/ContentPanel";
import HtmlModeExamView from "@/features/exams/components/HtmlModeExamView";
import PartInfo from "@/features/exams/components/PartInfo";
import TestHeader from "@/features/exams/components/TestHeader";
import TestNavigation from "@/features/exams/components/TestNavigation";
import { usePreventPageLeave } from "@/features/exams/hooks/usePreventPageLeave";
import useTestLogic from "@/features/exams/hooks/useTestLogic";
import { useWritingForm } from "@/features/exams/hooks/useWritingForm";
import { WritingPart } from "@/features/exams/types";
import {
  buildWritingHtmlPayload,
  HtmlWritingPartsMap,
} from "@/features/exams/utils/html-mode";
import { toastService } from "@/lib/toastService";
import ErrorMessage from "@/shared/components/atoms/error-message/ErrorMessage";
import LoadingSpinner from "@/shared/components/atoms/loading-spinner/LoadingSpinner";
import { TestType } from "@/shared/enums/test-type.enum";
import { get } from "lodash";
import { FormProvider } from "react-hook-form";
import { useParams } from "react-router-dom";

const WritingTestStep = () => {
  const { id } = useParams();
  const { form, onSubmit, query, writingMutation, finish } = useWritingForm(id);

  const parts: WritingPart[] = get(query, "data.writing_parts", []);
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
  } = useTestLogic<WritingPart>(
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

  // Optional HTML mode: iframe essays → existing writing-answers API
  if (isHtmlMode) {
    if (!parts.length) {
      return (
        <ErrorMessage
          title="HTML mode misconfigured"
          message="Writing HTML mode requires Part 1 / Part 2 writing ids from the material response."
        />
      );
    }

    const handleHtmlSubmit = (texts: HtmlWritingPartsMap) => {
      const payload = buildWritingHtmlPayload(
        parts.map((p) => ({ id: p.id, writing_task: p.writing_task })),
        texts
      );
      if (payload.length === 0) {
        toastService.error("No writing answers found to submit.");
        return;
      }
      writingMutation.mutate(payload);
    };

    return (
      <HtmlModeExamView
        skill="writing"
        testType={TestType.WRITING}
        materialType={String(get(query, "data.material.test_type", "Mock"))}
        htmlFileUrl={get(query, "data.html_file")}
        answerTime={typeof answer_time === "number" ? answer_time : null}
        isSubmitting={writingMutation.isPending}
        submitFailed={writingMutation.isError && !writingMutation.isPending}
        onSubmitWriting={handleHtmlSubmit}
      />
    );
  }

  if (query.data?.writing_parts.length === 0)
    return (
      <ErrorMessage
        title="Failed to load test"
        message="An error occurred while loading the test questions. Please try again later."
      />
    );

  return (
    <FormProvider {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex flex-col min-h-screen"
      >
        <div className="sticky top-0 z-50 bg-primary-foreground space-y-1">
          <TestHeader
            timeLeft={timeLeft}
            formatTime={formatTime}
            testType={TestType.WRITING}
            type={get(query, "data.material.test_type", "Mock")}
          />
          <PartInfo activePart={activePart} testType={TestType.WRITING} />
        </div>

        <Tabs
          value={activeTab}
          onValueChange={setActiveTab}
          className="flex flex-col flex-grow"
        >
          <ContentPanel
            data={parts}
            activeTab={activeTab}
            testType={TestType.WRITING}
            form={form}
            testId={id}
          />
          <TestNavigation
            data={parts}
            testType={TestType.WRITING}
            form={form}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            currentTabIndex={currentTabIndex}
            handlePrevious={handlePrevious}
            handleNext={handleNext}
            onSubmit={form.handleSubmit(onSubmit)}
            isTestFinished={isTestFinished}
            isLoading={writingMutation.isPending}
          />
        </Tabs>
      </form>
    </FormProvider>
  );
};

export default WritingTestStep;
