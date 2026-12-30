import { useCallback, useEffect, useRef, useState } from 'react'
import { FaMicrophone, FaMicrophoneSlash } from 'react-icons/fa'
import { BsArrowRight } from 'react-icons/bs'
import PageLayout, { PageHeading } from './PageLayout'
import maleVideo from '../assets/videos/male-ai.mp4'
import femaleVideo from '../assets/videos/female-ai.mp4'
import Timer from './Timer'
import api, { isCanceled } from '../utils/api'
import { answerTimeLeft, isAnswerWindowOpen, shouldSubmitAtDeadline } from '../utils/interviewTiming'
import { answerLengthLimit, appendAnswerTranscript } from '../utils/interviewRecognition'
import { useInterviewSpeech } from '../utils/useInterviewSpeech'

function Step2Interview({ interviewData, freshStart, onFinish }) {
  const { interviewId, questionCount, userName } = interviewData
  const [progress, setProgress] = useState(interviewData)
  const [offset, setOffset] = useState(() => interviewData.serverTime - Date.now())
  const [clock, setClock] = useState(Date.now)
  const [answer, setAnswer] = useState("")
  const [feedback, setFeedback] = useState("")
  const [continuation, setContinuation] = useState(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const draft = useRef("")
  const operation = useRef(null)
  const lastAttempt = useRef(null)
  const lastSubmitted = useRef(null)
  const videoRef = useRef(null)
  const updateDraft = useCallback((text) => {
    draft.current = text
    setAnswer(text)
  }, [])
  const appendTranscript = useCallback((text) => updateDraft(appendAnswerTranscript(draft.current, text)), [updateDraft])
  const { speak, cancelSpeech, speaking: isAIPlaying, subtitle, voiceGender, micState, micError, preview,
    canUseMic, startMic, stopMic, finishMic, discardMic } = useInterviewSpeech(videoRef, appendTranscript)

  const currentIndex = progress.index
  const currentQuestion = progress.question
  const timeLeft = answerTimeLeft(currentQuestion, offset, clock)
  const answerWindowOpen = isAnswerWindowOpen(currentQuestion, offset, clock)
  const retryingAnswer = Boolean(currentQuestion?.awaitingFeedback || error)
  const canStartMic = answerWindowOpen && !busy && !isAIPlaying && !retryingAnswer && answer.length < answerLengthLimit
  const videoSource = voiceGender === "male" ? maleVideo : femaleVideo
  const interviewDone = currentIndex >= questionCount

  const run = useCallback(async (action) => {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setError("")
    setBusy(true)
    try {
      await action(controller.signal)
    } catch (failure) {
      if (!isCanceled(failure)) setError(failure.response?.data?.message || "Could not complete this action. Please retry.")
    } finally {
      if (operation.current === controller) {
        operation.current = null
        setBusy(false)
      }
    }
  }, [])

  const openQuestion = useCallback((index) => run(async (signal) => {
    cancelSpeech()
    discardMic()
    const { data } = await api.post("/api/interview/question/start", { interviewId, questionIndex: index }, { signal })
    if (signal.aborted) return
    setOffset(data.serverTime - Date.now())
    setClock(Date.now())
    setProgress(data)
    updateDraft("")
    setFeedback("")
    setContinuation(null)
  }), [cancelSpeech, discardMic, interviewId, run, updateDraft])

  useEffect(() => {
    let cancelled = false
    const initialize = setTimeout(async () => {
      if (interviewData.question || interviewData.index >= interviewData.questionCount) return
      if (freshStart) {
        const greeting = userName ? `Hi ${userName}. ` : ""
        await speak(`${greeting}I'll ask you ${interviewData.questionCount} questions. Let's begin.`)
      }
      if (!cancelled) void openQuestion(interviewData.index)
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(initialize)
      operation.current?.abort()
      operation.current = null
    }
  }, [freshStart, interviewData, openQuestion, speak, userName])

  useEffect(() => {
    if (!currentQuestion || currentQuestion.awaitingFeedback) return
    const narration = setTimeout(() => { void speak(currentQuestion.question) }, 0)
    return () => clearTimeout(narration)
  }, [currentQuestion, speak])

  useEffect(() => {
    if (!currentQuestion) return
    const timer = setInterval(() => setClock(Date.now()), 200)
    return () => clearInterval(timer)
  }, [currentQuestion])

  const submitAnswer = useCallback(() => {
    if (lastSubmitted.current === currentIndex) return
    return run(async (signal) => {
      lastAttempt.current = currentIndex
      // Include the latest visible speech before taking the submission snapshot.
      finishMic()
      cancelSpeech()
      const { data } = await api.post("/api/interview/submit-answer", {
        interviewId, questionIndex: currentIndex, answer: draft.current,
      }, { signal })
      if (signal.aborted) return
      lastSubmitted.current = currentIndex
      setFeedback(data.feedback)
      setContinuation(data.progress)
      void speak(data.feedback)
    })
  }, [cancelSpeech, currentIndex, finishMic, interviewId, run, speak])

  useEffect(() => {
    if (!shouldSubmitAtDeadline({
      timeLeft, question: currentQuestion, feedback, busy, alreadySubmitted: lastAttempt.current === currentIndex,
    })) return
    const autoSubmit = setTimeout(() => {
      if (lastAttempt.current !== currentIndex) void submitAnswer()
    }, 0)
    return () => clearTimeout(autoSubmit)
  }, [busy, currentIndex, currentQuestion, feedback, submitAnswer, timeLeft])

  const finish = () => run(async (signal) => {
    cancelSpeech()
    discardMic()
    const { data } = await api.post("/api/interview/finish", { interviewId }, { signal })
    if (!signal.aborted) onFinish(data)
  })

  const handleNext = () => {
    if (!continuation) return
    if (continuation.index >= questionCount) return finish()
    void openQuestion(continuation.index)
  }

  const handleMic = () => {
    if (micState !== "idle") return stopMic()
    if (!canStartMic) return
    startMic(() => !operation.current && lastAttempt.current !== currentIndex && isAnswerWindowOpen(currentQuestion, offset))
  }

  const micLabel = {
    idle: "Speak answer",
    starting: "Cancel microphone",
    listening: "Stop recording",
    stopping: "Finishing transcript…",
  }[micState]
  let idleMicStatus = "You can edit your transcript or type an answer."
  if (!answerWindowOpen) idleMicStatus = "You can speak when the answer timer starts."
  else if (isAIPlaying) idleMicStatus = "Listen to the question first."
  else if (answer.length >= answerLengthLimit) idleMicStatus = "Answer limit reached. Edit the transcript to make room."
  const micStatus = micError || {
    idle: idleMicStatus,
    starting: "Waiting for the microphone. Allow access when your browser asks.",
    listening: "Listening. Your words appear below as you speak.",
    stopping: "Review your transcript when the microphone stops.",
  }[micState]

  return (
    <PageLayout>
      <PageHeading title="Practice room" description="Listen to the question, then speak or type your response." />
      <div className="session-grid">
        <aside className="session-sidebar">
          <div className="session-video">
            <div className="session-video-label">
              <span>AI interviewer</span>
              <span className="flex items-center gap-2"><span className="status-dot" aria-hidden="true" />{isAIPlaying ? "Speaking" : "Ready"}</span>
            </div>
            <video src={videoSource} key={videoSource} ref={videoRef} muted playsInline preload="auto" aria-hidden="true" />
            {subtitle && <p className="session-subtitle">{subtitle}</p>}
          </div>
          <div className="surface session-timer">
            <Timer timeLeft={timeLeft} totalTime={currentQuestion?.timeLimit || 60} />
            <div>
              <p className="font-bold">Time remaining</p>
              <p className="muted text-sm">{currentQuestion ? `Question ${Math.min(currentIndex + 1, questionCount)} of ${questionCount}` : `${questionCount} questions`}</p>
            </div>
          </div>
        </aside>

        <section className="surface session-answer" aria-label="Interview question and answer">
          {currentQuestion && (
            <div className="question-box">
              <p className="eyebrow">Question {Math.min(currentIndex + 1, questionCount)} of {questionCount}</p>
              <h2>{currentQuestion.question}</h2>
            </div>
          )}
          {!currentQuestion && !interviewDone && <p className="muted" role="status">Preparing your question…</p>}
          {error && <p className="notice notice-error" role="alert">{error}</p>}

          {currentQuestion && !feedback && !retryingAnswer && timeLeft > 0 && (
            <div className="voice-controls">
              {canUseMic ? (
                <>
                  <button type="button" onClick={handleMic}
                    disabled={micState === "stopping" || (micState === "idle" && !canStartMic)}
                    aria-describedby="interview-mic-status interview-voice-privacy"
                    className={`button ${micState === "idle" ? "button-secondary" : "button-primary"}`}>
                    {micState === "listening" ? <FaMicrophoneSlash aria-hidden="true" /> : <FaMicrophone aria-hidden="true" />}
                    {micLabel}
                  </button>
                  <div>
                    <p id="interview-mic-status" role="status" className="text-sm font-semibold">{micStatus}</p>
                    <p id="interview-voice-privacy" className="muted mt-1 text-xs">
                      Your browser may process speech online. AceIt submits your transcript as text for feedback.
                    </p>
                  </div>
                </>
              ) : (
                <p className="muted text-sm" role="status">Speech recognition is unavailable in this browser. You can type your answer below.</p>
              )}
            </div>
          )}

          {currentQuestion && (
            <div>
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <label htmlFor="interview-answer" className="font-bold">Your answer</label>
                <span id="answer-length" className="muted text-xs tabular-nums">{answer.length} / {answerLengthLimit} characters</span>
              </div>
              <textarea id="interview-answer" className="field answer-input" aria-describedby="answer-length"
                placeholder={canUseMic ? "Speak to fill in your answer, or type here…" : "Type your answer here…"}
                onChange={(event) => updateDraft(event.target.value)} value={answer} maxLength={answerLengthLimit}
                disabled={busy || Boolean(feedback) || retryingAnswer || timeLeft === 0} />
              {preview && <p className="muted mt-2 wrap-anywhere text-sm"><strong>Transcribing</strong> · {preview}</p>}
            </div>
          )}

          {interviewDone && !feedback && (
            <button disabled={busy} onClick={finish} className="button button-primary self-start">
              {busy ? "Finishing…" : "Finish interview"}
            </button>
          )}
          {!currentQuestion && !interviewDone && error && (
            <button disabled={busy} onClick={() => openQuestion(currentIndex)} className="button button-secondary self-start">Retry question</button>
          )}
          {currentQuestion && !feedback && (
            <button onClick={submitAnswer} disabled={busy} className="button button-primary self-start">
              {busy ? "Submitting…" : retryingAnswer ? "Retry answer" : "Submit answer"} <BsArrowRight aria-hidden="true" />
            </button>
          )}
          {feedback && (
            <div className="notice space-y-3">
              <h2 className="section-title">Answer feedback</h2>
              <p>{feedback}</p>
              <button onClick={handleNext} disabled={busy} className="button button-primary">
                {continuation?.index === questionCount ? "Finish interview" : "Next question"} <BsArrowRight aria-hidden="true" />
              </button>
            </div>
          )}
        </section>
      </div>
    </PageLayout>
  );
}

export default Step2Interview;
