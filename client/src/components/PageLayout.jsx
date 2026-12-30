import { BsArrowLeft } from "react-icons/bs";
import { Link } from "react-router-dom";
import Navbar from "./Navbar";

export function PageHeading({ title, description, backTo, backLabel, actions }) {
  return (
    <header className="page-heading">
      {backTo && <Link to={backTo} className="back-link"><BsArrowLeft aria-hidden="true" />{backLabel}</Link>}
      <div className="heading-row">
        <div>
          <h1>{title}</h1>
          {description && <p>{description}</p>}
        </div>
        {actions}
      </div>
    </header>
  );
}

export function PageState({ children, error, onRetry, action }) {
  return (
    <PageLayout>
      <div className="surface page-state">
        <p role={error ? "alert" : "status"}>{children}</p>
        <div className="button-row justify-center">
          {onRetry && <button type="button" className="button button-secondary" onClick={onRetry}>Try again</button>}
          {action}
        </div>
      </div>
    </PageLayout>
  );
}

export default function PageLayout({ children, className = "" }) {
  return (
    <>
      <Navbar />
      <main id="main-content" className={`shell workspace ${className}`} tabIndex={-1}>
        {children}
      </main>
    </>
  );
}
