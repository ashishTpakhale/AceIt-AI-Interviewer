import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import api, { isCanceled } from '../utils/api'
import { BsArrowRight, BsClockHistory, BsFileEarmarkText } from 'react-icons/bs'
import PageLayout, { PageHeading } from '../components/PageLayout'
function InterviewHistory() {
    const [result, setResult] = useState(null)
    const [version, setVersion] = useState(0)
    const [pageError, setPageError] = useState("")
    const [loadingMore, setLoadingMore] = useState(false)
    const paging = useRef(null)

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
        <PageLayout className="workspace-narrow">
            <PageHeading title="Interview history" description="Resume unfinished sessions and revisit feedback from past interviews."
                actions={<Link to="/interview" className="button button-primary">New interview <BsArrowRight aria-hidden="true" /></Link>} />
            {!data ? (
                <p className="surface page-state" role="status">Loading interview history…</p>
            ) : data.error ? (
                <div className="surface page-state">
                    <p className="notice notice-error" role="alert">{data.error}</p>
                    <button className="button button-secondary mt-4" onClick={() => setVersion(version + 1)}>Try again</button>
                </div>
            ) : interviews.length === 0 ? (
                <div className="surface empty-state">
                    <span className="icon-tile"><BsClockHistory aria-hidden="true" /></span>
                    <h2 className="section-title">No interviews yet</h2>
                    <p className="muted">Your practice sessions and reports will appear here.</p>
                </div>
            ) : (
                <ul className="surface history-list">
                    {interviews.map((item) => {
                        const completed = item.status === "completed";
                        const date = new Date(item.createdAt);
                        return (
                            <li key={item._id}>
                                <Link className="history-entry" to={completed ? `/report/${item._id}` : `/interview?id=${item._id}`}>
                                    <span className="icon-tile history-icon">{completed ? <BsFileEarmarkText aria-hidden="true" /> : <BsClockHistory aria-hidden="true" />}</span>
                                    <div className="history-role">
                                        <h2>{item.role}</h2>
                                        <p>{item.experience} · {item.mode}</p>
                                        <time dateTime={item.createdAt}>{date.toLocaleDateString(undefined, { dateStyle: "medium" })}</time>
                                    </div>
                                    <div className="history-action">
                                        {completed && <span className="history-score" aria-label={`Score ${item.finalScore ?? 0} out of 10`}>{item.finalScore ?? 0}<small>/10</small></span>}
                                        <span className={`chip ${completed ? "" : "chip-pending"}`}>{completed ? "View report" : "Resume"}</span>
                                        <BsArrowRight aria-hidden="true" />
                                    </div>
                                </Link>
                            </li>
                        );
                    })}
                </ul>
            )}
            {pageError && <p className="notice notice-error mt-4" role="alert">{pageError}</p>}
            {data?.nextCursor && (
                <div className="mt-6 text-center">
                    <button onClick={loadMore} disabled={loadingMore} className="button button-secondary">
                        {loadingMore ? "Loading…" : "Load more"}
                    </button>
                </div>
            )}
        </PageLayout>
    );
}

export default InterviewHistory;
