import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { FaMicrophone, FaMicrophoneSlash } from 'react-icons/fa'
import { BsArrowRight } from 'react-icons/bs'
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
    <div className='min-h-screen bg-linear-to-br from-emerald-50 via-white to-teal-100 flex items-center justify-center p-4 sm:p-6'>
      <div className='w-full max-w-350 min-h-[80vh] bg-white rounded-3xl shadow-2xl border border-gray-200 flex flex-col lg:flex-row overflow-hidden'>

        {/* video section */}
        <div className='w-full lg:w-[35%] bg-white flex flex-col items-center p-6 space-y-6 border-r border-gray-200'>
          <div className='w-full max-w-md rounded-2xl overflow-hidden shadow-xl'>
            <video
              src={videoSource}
              key={videoSource}
              ref={videoRef}
              muted
              playsInline
              preload="auto"
              className="w-full h-auto object-cover"
            />
          </div>

          {/* subtitle */}
          {subtitle && (
            <div className='w-full max-w-md bg-gray-50 border border-gray-200 rounded-xl p-4 shadow-sm'>
              <p className='text-gray-700 text-sm sm:text-base font-medium text-center leading-relaxed'>{subtitle}</p>
            </div>
          )}


          {/* timer Area */}
          <div className='w-full max-w-md bg-white border border-gray-200 rounded-2xl shadow-md p-6 space-y-5'>
            <div className='flex justify-between items-center'>
              <span className='text-sm text-gray-500'>
                Interview Status
              </span>
              {isAIPlaying && <span className='text-sm font-semibold text-emerald-600'>
                {isAIPlaying ? "AI Speaking" : ""}
              </span>}
            </div>

            <div className="h-px bg-gray-200"></div>

            <div className='flex justify-center'>

              <Timer timeLeft={timeLeft} totalTime={currentQuestion?.timeLimit || 60} />
            </div>

            <div className="h-px bg-gray-200"></div>

            <div className='grid grid-cols-2 gap-6 text-center'>
              <div>
                <span className='text-2xl font-bold text-emerald-600'>{Math.min(currentIndex + 1, questionCount)}</span>
                <span className='text-xs text-gray-400'>Current Questions</span>
              </div>

              <div>
                <span className='text-2xl font-bold text-emerald-600'>{questionCount}</span>
                <span className='text-xs text-gray-400'>Total Questions</span>
              </div>
            </div>


          </div>
        </div>

        {/* Text section */}

        <div className='flex-1 flex flex-col p-4 sm:p-6 md:p-8 relative'>
          <h2 className='text-xl sm:text-2xl font-bold text-emerald-600 mb-6'>
            AI Smart Interview
          </h2>


          {currentQuestion && (<div className='relative mb-6 bg-gray-50 p-4 sm:p-6 rounded-2xl border border-gray-200 shadow-sm'>
            <p className='text-xs sm:text-sm text-gray-400 mb-2'>
              Question {Math.min(currentIndex + 1, questionCount)} of {questionCount}
            </p>

            <div className='text-base sm:text-lg font-semibold text-gray-800 leading-relaxed '>{currentQuestion.question}</div>
          </div>)
          }
          {!currentQuestion && !interviewDone && <p className="mb-4 text-gray-600">Preparing your question…</p>}
          {error && <p className="mb-4 text-red-700" role="alert">{error}</p>}
          {currentQuestion && !feedback && !retryingAnswer && timeLeft > 0 && (
            <div className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
              {canUseMic ? (
                <>
                  <button
                    type="button"
                    onClick={handleMic}
                    disabled={micState === "stopping" || (micState === "idle" && !canStartMic)}
                    aria-describedby="interview-mic-status interview-voice-privacy"
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-55 sm:w-auto">
                    {micState === "listening" ? <FaMicrophoneSlash aria-hidden="true" /> : <FaMicrophone aria-hidden="true" />}
                    {micLabel}
                  </button>
                  <p id="interview-mic-status" role="status" className="mt-2 text-sm text-gray-700">{micStatus}</p>
                  <p id="interview-voice-privacy" className="mt-1 text-xs text-gray-600">
                    Your browser may process speech online. AceIt submits your transcript as text for feedback.
                  </p>
                </>
              ) : (
                <p className="text-sm text-gray-700" role="status">
                  Speech recognition is unavailable in this browser. You can type your answer below.
                </p>
              )}
            </div>
          )}
          {currentQuestion && <>
            <label htmlFor="interview-answer" className="mb-2 font-medium text-gray-800">Your answer</label>
            <textarea
              id="interview-answer"
              placeholder={canUseMic ? "Speak to fill in your answer, or type here…" : "Type your answer here…"}
              onChange={(e) => updateDraft(e.target.value)}
              value={answer}
              maxLength={answerLengthLimit}
              disabled={busy || Boolean(feedback) || retryingAnswer || timeLeft === 0}
              className="min-h-28 flex-1 bg-gray-100 p-4 sm:p-6 rounded-2xl resize-y outline-none border border-gray-200 focus:ring-2 focus:ring-emerald-500 transition text-gray-800"
            />
            {preview && (
              <p className="mt-2 break-words text-sm text-gray-600">
                <span className="font-medium">Transcribing:</span> {preview}
              </p>
            )}
          </>}


          {interviewDone && !feedback && (
            <button disabled={busy} onClick={finish} className="mt-6 rounded-xl bg-emerald-600 p-4 font-semibold text-white">
              {busy ? "Finishing…" : "Finish Interview"}
            </button>
          )}
          {!currentQuestion && !interviewDone && error && (
            <button disabled={busy} onClick={() => openQuestion(currentIndex)} className="mt-6 rounded-xl bg-emerald-600 p-4 text-white">
              Retry question
            </button>
          )}
          {currentQuestion && !feedback && (
            <div className="flex items-center gap-4 mt-6">
              <motion.button
                onClick={submitAnswer}
                disabled={busy}
                whileTap={{ scale: 0.95 }}
                className="flex-1 bg-gradient-to-r from-emerald-600 to-teal-500 text-white py-3 sm:py-4 rounded-2xl shadow-lg hover:opacity-90 transition font-semibold disabled:bg-gray-500">
                {busy ? "Submitting…" : retryingAnswer ? "Retry Answer" : "Submit Answer"}
              </motion.button>
            </div>
          )}
          {feedback && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
              className="mt-6 bg-emerald-50 border border-emerald-200 rounded-2xl shadow-sm p-5">
              <p className="text-emerald-700 font-medium mb-4">{feedback}</p>
              <button onClick={handleNext} disabled={busy}
                className="w-full bg-gradient-to-r from-emerald-600 to-teal-500 text-white py-3 rounded-xl shadow-md hover:opacity-90 transition flex items-center justify-center gap-1">
                {continuation?.index === questionCount ? "Finish Interview" : "Next Question"} <BsArrowRight size={18} />
              </button>
            </motion.div>
          )}
        </div>
      </div>

    </div>
  )
}

export default Step2Interview
