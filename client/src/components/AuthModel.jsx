import { lazy, Suspense, useCallback, useEffect, useRef } from "react";
import { useSelector } from "react-redux";
import { BsX } from "react-icons/bs";
import LoadErrorBoundary from "./LoadErrorBoundary";

const Auth = lazy(() => import("../pages/Auth"));

export default function AuthModel({ onClose }) {
  const dialog = useRef(null);
  const { userData } = useSelector((state) => state.user);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  const dismiss = useCallback(() => {
    dialog.current.close();
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (userData) dismiss();
  }, [userData, dismiss]);

  return (
    <dialog ref={dialog} className="auth-dialog" aria-label="Sign in to AceIt"
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}>
      <button type="button" className="dialog-close" onClick={dismiss} aria-label="Close sign-in">
        <BsX size={24} aria-hidden="true" />
      </button>
      <LoadErrorBoundary fallback={
        <div className="surface auth-content">
          <p role="alert">Could not load sign-in.</p>
          <button className="button button-secondary mt-4" onClick={() => window.location.reload()}>Reload page</button>
        </div>
      }>
        <Suspense fallback={<p className="surface auth-content" role="status">Loading sign-in…</p>}>
          <Auth isModel />
        </Suspense>
      </LoadErrorBoundary>
    </dialog>
  );
}
