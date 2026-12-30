import { useCallback, useEffect, useRef } from "react";
import { useSelector } from "react-redux";
import { BsX } from "react-icons/bs";
import Auth from "../pages/Auth";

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
    <dialog ref={dialog} className="auth-dialog" aria-labelledby="sign-in-title"
      onCancel={(event) => { event.preventDefault(); dismiss(); }}
      onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}>
      <button type="button" className="dialog-close" onClick={dismiss} aria-label="Close sign-in">
        <BsX size={24} aria-hidden="true" />
      </button>
      <Auth isModel />
    </dialog>
  );
}
