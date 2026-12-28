import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import api, { isCanceled } from '../utils/api'
import { FaArrowLeft } from 'react-icons/fa'
function InterviewHistory() {
    const [result, setResult] = useState(null)
    const [version, setVersion] = useState(0)
    const [pageError, setPageError] = useState("")
    const [loadingMore, setLoadingMore] = useState(false)
    const paging = useRef(null)
    const navigate = useNavigate()

    useEffect(() => {
        const controller = new AbortController()
        api.get("/api/interview/get-interview", { signal: controller.signal })
            .then(({ data, headers }) => setResult({ interviews: data, nextCursor: headers["x-next-cursor"], version }))
            .catch((error) => {
                if (!isCanceled(error)) setResult({ error: error.response?.data?.message || "Could not load history.", version })
            })
        return () => {
            controller.abort()
            paging.current?.abort()
        }
    }, [version])

    const data = result?.version === version ? result : null
    const interviews = data?.interviews || []

    const loadMore = async () => {
        if (!data?.nextCursor || paging.current) return
        const controller = new AbortController()
        paging.current = controller
        setLoadingMore(true)
        setPageError("")
        try {
            const response = await api.get("/api/interview/get-interview", {
                params: { cursor: data.nextCursor }, signal: controller.signal,
            })
            setResult((previous) => previous?.version === version ? {
                ...previous, interviews: [...previous.interviews, ...response.data], nextCursor: response.headers["x-next-cursor"],
            } : previous)
        } catch (error) {
            if (!isCanceled(error)) setPageError(error.response?.data?.message || "Could not load more interviews.")
        } finally {
            paging.current = null
            if (!controller.signal.aborted) setLoadingMore(false)
        }
    }

    return (
        <div className='min-h-screen bg-linear-to-br from-gray-50 to-emerald-50 py-10' >
            <div className='w-[90vw] lg:w-[70vw] max-w-[90%] mx-auto'>

                <div className='mb-10 w-full flex items-start gap-4 flex-wrap'>
                    <button
                        onClick={() => navigate("/")}
                        className='mt-1 p-3 rounded-full bg-white shadow hover:shadow-md transition'><FaArrowLeft className='text-gray-600' /></button>

                    <div>
                        <h1 className='text-3xl font-bold flex-nowrap text-gray-800'>
                            Interview History
                        </h1>
                        <p className='text-gray-500 mt-2'>
                            Track your past interviews and performance reports
                        </p>

                    </div>
                </div>


                {!data ? <p role="status">Loading interview history…</p> :
                    data.error ? <div role="alert" className="text-red-700">
                        {data.error} <button className="underline" onClick={() => setVersion(version + 1)}>Retry</button>
                    </div> : interviews.length === 0 ?
                    <div className='bg-white p-10 rounded-2xl shadow text-center'>
                        <p className='text-gray-500'>
                            No interviews found. Start your first interview.
                        </p>

                    </div>

                    :

                    <div className='grid gap-6'>
                        {interviews.map((item) => (
                            <Link key={item._id}
                            to={item.status === "completed" ? `/report/${item._id}` : `/interview?id=${item._id}`}
                             className='bg-white p-6 rounded-2xl shadow-md hover:shadow-xl transition-all duration-300 cursor-pointer border border-gray-100'>
                                <div className='flex flex-col md:flex-row md:items-center md:justify-between gap-4'>
                                    <div>
                                        <h3 className="text-lg font-semibold text-gray-800">
                                            {item.role}
                                        </h3>

                                        <p className="text-gray-500 text-sm mt-1">
                                            {item.experience} • {item.mode}
                                        </p>

                                        <p className="text-xs text-gray-400 mt-2">
                                            {new Date(item.createdAt).toLocaleDateString()}
                                        </p>
                                    </div>

                                    <div className='flex items-center gap-6'>

                                        {/* SCORE */}
                                        <div className="text-right">
                                            <p className="text-xl font-bold text-emerald-600">
                                                {item.finalScore || 0}/10
                                            </p>
                                            <p className="text-xs text-gray-400">
                                                Overall Score
                                            </p>
                                        </div>

                                        {/* STATUS BADGE */}
                                        <span
                                            className={`px-4 py-1 rounded-full text-xs font-medium ${item.status === "completed"
                                                    ? "bg-emerald-100 text-emerald-700"
                                                    : "bg-yellow-100 text-yellow-700"
                                                }`}
                                        >
                                            {item.status === "completed" ? "Completed" : "Resume"}
                                        </span>


                                    </div>
                                </div>

                            </Link>

                        ))
                        }

                    </div>
                }
                {pageError && <p className="mt-4 text-center text-red-700" role="alert">{pageError}</p>}
                {data?.nextCursor && (
                    <div className="mt-6 text-center">
                        <button onClick={loadMore} disabled={loadingMore} className="rounded-xl bg-white px-4 py-2 shadow">
                            {loadingMore ? "Loading…" : "Load more"}
                        </button>
                    </div>
                )}
            </div>

        </div>
    )
}

export default InterviewHistory
