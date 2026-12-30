import { useState } from "react";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import {
  BsArrowRight, BsArrowUpRight, BsBarChart, BsBriefcase, BsClock,
  BsFileEarmarkText, BsMic, BsSoundwave,
} from "react-icons/bs";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";
import AuthModel from "../components/AuthModel";
import interviewPreview from "../assets/interview-preview.webp";

const steps = [
  { icon: BsBriefcase, title: "Set your focus", description: "Choose a role, experience level, and interview type. Add your résumé to practice with questions about your work." },
  { icon: BsMic, title: "Practice out loud", description: "Answer timed questions by voice or text. Follow-up questions adapt to what you say." },
  { icon: BsBarChart, title: "Review your answers", description: "See where your answers were strong and what to practice next. Download your feedback or revisit it in History." },
];

const details = [
  { icon: BsMic, title: "Voice or text", description: "Speak naturally or type your answer" },
  { icon: BsClock, title: "Timed questions", description: "Practice under interview conditions" },
  { icon: BsFileEarmarkText, title: "Actionable feedback", description: "Get a breakdown for each question" },
];

export default function Home() {
  const { userData } = useSelector((state) => state.user);
  const [showAuth, setShowAuth] = useState(false);
  const navigate = useNavigate();
  const open = (path) => userData ? navigate(path) : setShowAuth(true);

  return (
    <>
      <Navbar />
      <main id="main-content" tabIndex={-1}>
        <section className="shell hero">
          <div className="hero-copy">
            <p className="eyebrow"><span className="status-dot" /> AI-powered interview practice</p>
            <h1>Practice for <em>your<br className="hero-break" /> next interview.</em></h1>
            <p className="hero-description">Rehearse for the role you want with realistic mock interviews, adaptive follow-ups, and feedback on every answer.</p>
            <div className="button-row">
              <button className="button button-primary" onClick={() => open("/interview")}>Start interview <BsArrowRight aria-hidden="true" /></button>
              <button className="button button-secondary" onClick={() => open("/history")}>View history <BsArrowUpRight aria-hidden="true" /></button>
            </div>
          </div>
          <figure className="preview-frame">
            <div className="preview-header">
              <span><BsSoundwave aria-hidden="true" /> Practice room</span>
              <span className="preview-label">Session preview</span>
            </div>
            <img src={interviewPreview} width="1050" height="700" alt="Candidate wearing earbuds during a mock interview" fetchPriority="high" />
            <figcaption className="preview-caption">
              <span className="icon-tile"><BsMic aria-hidden="true" /></span>
              <div>
                <span className="eyebrow">Example question</span>
                <p>Tell me about a project you’re proud of.</p>
              </div>
            </figcaption>
          </figure>
        </section>

        <section className="shell highlights" aria-label="Practice features">
          {details.map(({ icon: Icon, title, description }) => (
            <div className="highlight" key={title}>
              <span className="icon-tile"><Icon aria-hidden="true" /></span>
              <div><h2>{title}</h2><p>{description}</p></div>
            </div>
          ))}
        </section>

        <section className="workflow">
          <div className="shell">
            <h2>How practice works</h2>
            <ol className="workflow-grid">
              {steps.map(({ icon: Icon, title, description }, index) => (
                <li className="surface workflow-card" key={title}>
                  <div className="workflow-card-top">
                    <span className="icon-tile"><Icon aria-hidden="true" /></span>
                    <span className="eyebrow">Step {index + 1}</span>
                  </div>
                  <h3>{title}</h3>
                  <p>{description}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>
      <Footer />
      {showAuth && <AuthModel onClose={() => setShowAuth(false)} />}
    </>
  );
}
