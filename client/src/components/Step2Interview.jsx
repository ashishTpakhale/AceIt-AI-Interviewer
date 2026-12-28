import { useCallback, useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { FaMicrophone, FaMicrophoneSlash } from 'react-icons/fa'
import { BsArrowRight } from 'react-icons/bs'
import maleVideo from '../assets/videos/male-ai.mp4'
import femaleVideo from '../assets/videos/female-ai.mp4'
import Timer from './Timer'
import api, { isCanceled } from '../utils/api'
import { answerTimeLeft, shouldSubmitAtDeadline } from '../utils/interviewTiming'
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
  const operation = useRef(null)
  const autoSubmitted = useRef(null)
  const videoRef = useRef(null)
  const appendTranscript = useCallback((text) => setAnswer((previous) => (previous + text).slice(0, 5000)), [])
  const { speak, cancelSpeech, speaking: isAIPlaying, subtitle, voiceGender, micOn: isMicOn,
    micError, canUseMic, stopMic, toggleMic } = useInterviewSpeech(videoRef, appendTranscript)

  const currentIndex = progress.index
  const currentQuestion = progress.question
  const timeLeft = answerTimeLeft(currentQuestion, offset, clock)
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
    stopMic()
    const { data } = await api.post("/api/interview/question/start", { interviewId, questionIndex: index }, { signal })
    if (signal.aborted) return
    setOffset(data.serverTime - Date.now())
    setClock(Date.now())
    setProgress(data)
    setAnswer("")
    setFeedback("")
    setContinuation(null)
  }), [cancelSpeech, interviewId, run, stopMic])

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

  const submitAnswer = useCallback(() => run(async (signal) => {
    stopMic()
    cancelSpeech()
    const { data } = await api.post("/api/interview/submit-answer", { interviewId, questionIndex: currentIndex, answer }, { signal })
    if (signal.aborted) return
    setFeedback(data.feedback)
    setContinuation(data.progress)
    void speak(data.feedback)
  }), [answer, cancelSpeech, currentIndex, interviewId, run, speak, stopMic])

  useEffect(() => {
    if (!shouldSubmitAtDeadline({
      timeLeft, question: currentQuestion, feedback, busy, alreadySubmitted: autoSubmitted.current === currentIndex,
    })) return
    const autoSubmit = setTimeout(() => {
      if (operation.current) return
      autoSubmitted.current = currentIndex
      void submitAnswer()
    }, 0)
    return () => clearTimeout(autoSubmit)
  }, [busy, currentIndex, currentQuestion, feedback, submitAnswer, timeLeft])

  const finish = () => run(async (signal) => {
    cancelSpeech()
    stopMic()
    const { data } = await api.post("/api/interview/finish", { interviewId }, { signal })
    if (!signal.aborted) onFinish(data)
  })

  const handleNext = () => {
    if (!continuation) return
    if (continuation.index >= questionCount) return finish()
    void openQuestion(continuation.index)
  }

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
          {micError && <p className="mb-4 text-gray-600" role="status">{micError}</p>}
          {currentQuestion && <textarea
            placeholder="Type your answer here..."
            onChange={(e) => setAnswer(e.target.value)}
            value={answer}
            maxLength={5000}
            disabled={busy || Boolean(feedback) || currentQuestion.awaitingFeedback}
            className="flex-1 bg-gray-100 p-4 sm:p-6 rounded-2xl resize-none outline-none border border-gray-200 focus:ring-2 focus:ring-emerald-500 transition text-gray-800" />}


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
              {canUseMic && !currentQuestion.awaitingFeedback && (
                <motion.button
                  aria-label={isMicOn ? "Stop microphone" : "Start microphone"}
                  onClick={toggleMic}
                  disabled={busy || isAIPlaying}
                  whileTap={{ scale: 0.9 }}
                  className="w-12 h-12 sm:w-14 sm:h-14 flex items-center justify-center rounded-full bg-black text-white shadow-lg disabled:opacity-50">
                  {isMicOn ? <FaMicrophone size={20} /> : <FaMicrophoneSlash size={20} />}
                </motion.button>
              )}
              <motion.button
                onClick={submitAnswer}
                disabled={busy}
                whileTap={{ scale: 0.95 }}
                className="flex-1 bg-gradient-to-r from-emerald-600 to-teal-500 text-white py-3 sm:py-4 rounded-2xl shadow-lg hover:opacity-90 transition font-semibold disabled:bg-gray-500">
                {busy ? "Submitting…" : currentQuestion.awaitingFeedback || error ? "Retry Answer" : "Submit Answer"}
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
