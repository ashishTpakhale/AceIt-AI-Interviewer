import { BsArrowRight, BsBarChart, BsClock, BsFileEarmarkArrowUp, BsMic } from "react-icons/bs";
import { useRef, useState } from 'react';
import api from '../utils/api';
import { interviewRequest, writeSessionValue } from '../utils/sessionStorage';
import { useDispatch, useSelector } from 'react-redux';
import { setUserData } from '../redux/userSlice';
function Step1SetUp({ onStart }) {
    const {userData}= useSelector((state)=>state.user)
    const dispatch = useDispatch()
    const [role, setRole] = useState("");
    const [experience, setExperience] = useState("");
    const [mode, setMode] = useState("Technical");
    const [resumeFile, setResumeFile] = useState(null);
    const [loading, setLoading] = useState(false);
    const [projects, setProjects] = useState([]);
    const [skills, setSkills] = useState([]);
    const [analysisDone, setAnalysisDone] = useState(false);
    const [analyzing, setAnalyzing] = useState(false);
    const [setupError, setSetupError] = useState("");
    const [resumeError, setResumeError] = useState("");
    const fileInput = useRef(null);
    const starting = useRef(false);
    const request = useRef(null);


    const handleUploadResume = async () => {
        if (!resumeFile || analyzing) return;
        setAnalyzing(true)
        setResumeError("")

        const formdata = new FormData()
        formdata.append("resume", resumeFile)

        try {
            const result = await api.post("/api/interview/resume", formdata)

            setRole(result.data.role || "");
            setExperience(result.data.experience || "");
            setProjects(result.data.projects || []);
            setSkills(result.data.skills || []);
            setAnalysisDone(true);

        } catch (error) {
            setResumeError(error.response?.data?.message || "Could not analyze the resume. Please retry.")
        } finally {
            setAnalyzing(false);
        }
    }

    const handleStart = async () => {
        if (starting.current) return;
        starting.current = true;
        setLoading(true)
        setSetupError("")
        try {
            const payload = { role, experience, mode, projects, skills };
            const setup = JSON.stringify(payload);
            const storageKey = "aceit-interview-request:" + userData._id;
            if (request.current?.setup !== setup) request.current = { setup, id: await interviewRequest(setup, storageKey) };
            const result = await api.post("/api/interview/generate-questions", payload, {
                headers: { "Idempotency-Key": request.current.id },
            });
            writeSessionValue(storageKey, null);
           if(userData){
            dispatch(setUserData({...userData , credits:result.data.creditsLeft}))
           }
           onStart(result.data)

        } catch (error) {
            setSetupError(error.response?.data?.message || "Could not start the interview. Please retry.")
        } finally {
            starting.current = false
            setLoading(false)
        }
    }
    return (
        <div className="setup-grid">
            <form className="surface setup-form" onSubmit={(event) => { event.preventDefault(); handleStart(); }}>
                <h2 className="section-title">Session details</h2>
                <div className="setup-fields">
                    <label>
                        <span>Target role</span>
                        <input className="field" type="text" required placeholder="e.g. Frontend developer"
                            value={role} onChange={(event) => setRole(event.target.value)} />
                    </label>
                    <label>
                        <span>Experience</span>
                        <input className="field" type="text" required placeholder="e.g. 2 years"
                            value={experience} onChange={(event) => setExperience(event.target.value)} />
                    </label>
                    <label>
                        <span>Interview type</span>
                        <select className="field" value={mode} onChange={(event) => setMode(event.target.value)}>
                            <option value="Technical">Technical interview</option>
                            <option value="HR">HR interview</option>
                        </select>
                    </label>
                </div>

                <section className="resume-section" aria-labelledby="resume-heading">
                    <h3 id="resume-heading" className="font-bold">Résumé <span className="muted text-sm font-normal">· Optional</span></h3>
                    {!analysisDone ? (
                        <>
                            <div className="upload-area">
                                <input ref={fileInput} type="file" accept="application/pdf" hidden disabled={analyzing}
                                    onChange={(event) => { setResumeFile(event.target.files[0]); setResumeError(""); }} />
                                <span className="icon-tile"><BsFileEarmarkArrowUp aria-hidden="true" /></span>
                                <div className="min-w-0 flex-1">
                                    <p className="font-semibold wrap-anywhere">{resumeFile ? resumeFile.name : "Use your résumé to tailor questions"}</p>
                                    <p className="muted text-sm">PDF format</p>
                                </div>
                                <button className="button button-secondary button-small" type="button" disabled={analyzing}
                                    onClick={() => fileInput.current?.click()}>
                                    {resumeFile ? "Change PDF" : "Choose PDF"}
                                </button>
                                {resumeFile && (
                                    <button className="button button-secondary button-small" disabled={analyzing} type="button" onClick={handleUploadResume}>
                                        {analyzing ? "Analyzing…" : "Analyze résumé"}
                                    </button>
                                )}
                            </div>
                            <p className="muted mt-3 text-sm">If you analyze a résumé, the AI provider processes text from your PDF. Remove personal details you don’t want to share.</p>
                        </>
                    ) : (
                        <div className="notice mt-3 space-y-3" role="status">
                            <p className="font-semibold">Résumé analyzed</p>
                            {projects.length > 0 && (
                                <div>
                                    <p className="font-semibold">Projects</p>
                                    <ul className="list-disc pl-5 text-sm">
                                        {projects.map((project, index) => (
                                            <li key={index}>
                                                {typeof project === "string" ? project : project.name}
                                                {project.techStack?.length > 0 && <span> · {project.techStack.join(", ")}</span>}
                                                {project.contribution && <p>{project.contribution}</p>}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                            {skills.length > 0 && (
                                <div>
                                    <p className="font-semibold">Skills</p>
                                    <p className="text-sm">{skills.join(", ")}</p>
                                </div>
                            )}
                        </div>
                    )}
                    {resumeError && <p role="alert" className="notice notice-error mt-3">{resumeError}</p>}
                </section>

                <div className="button-row mt-6">
                    <button type="submit" className="button button-primary" disabled={!role || !experience || loading}>
                        {loading ? "Starting…" : "Start interview"} <BsArrowRight aria-hidden="true" />
                    </button>
                </div>
                {setupError && <p role="alert" className="notice notice-error mt-3">{setupError}</p>}
            </form>

            <aside className="surface setup-guide">
                <h2 className="section-title">What to expect</h2>
                <ul>
                    <li><BsClock aria-hidden="true" /><div><strong>Timed questions</strong><p>Each question has its own answer window.</p></div></li>
                    <li><BsMic aria-hidden="true" /><div><strong>Voice or text</strong><p>Speak, type, or edit your transcript before submitting.</p></div></li>
                    <li><BsBarChart aria-hidden="true" /><div><strong>Feedback as you practice</strong><p>Review how you did and where to improve.</p></div></li>
                </ul>
            </aside>
        </div>
    );
}

export default Step1SetUp;
