import { useEffect, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { NavLink, Link, useNavigate } from "react-router-dom";
import { BsCoin } from "react-icons/bs";
import { HiOutlineLogout } from "react-icons/hi";
import { signOut } from "firebase/auth";
import api from "../utils/api";
import { auth } from "../utils/firebase";
import { setUserData } from "../redux/userSlice";
import AuthModel from "./AuthModel";
import Brand from "./Brand";

export default function Navbar() {
  const { userData } = useSelector((state) => state.user);
  const [panel, setPanel] = useState(null);
  const [showAuth, setShowAuth] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const controls = useRef(null);
  const navigate = useNavigate();
  const dispatch = useDispatch();

  useEffect(() => {
    if (!panel) return;
    const dismiss = (event) => {
      if (!controls.current?.contains(event.target)) setPanel(null);
    };
    const escape = (event) => {
      if (event.key !== "Escape") return;
      controls.current?.querySelector('[aria-expanded="true"]')?.focus();
      setPanel(null);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [panel]);

  const toggle = (next) => {
    if (!userData) return setShowAuth(true);
    setPanel(panel === next ? null : next);
  };

  const handleLogout = async () => {
    try {
      setLogoutError("");
      await api.post("/api/auth/logout");
      dispatch(setUserData(null));
      setPanel(null);
      navigate("/");
      await signOut(auth);
    } catch (error) {
      setLogoutError(error.response?.data?.message || "Could not complete sign-out. Please retry.");
    }
  };

  return (
    <header className="site-header">
      <a href="#main-content" className="skip-link">Skip to content</a>
      <div className="shell nav-shell">
        <Brand />
        <nav className="site-nav" aria-label="Main navigation">
          <NavLink to="/" end>Overview</NavLink>
          <NavLink to="/interview">Practice</NavLink>
          <NavLink to="/history">History</NavLink>
          <NavLink to="/pricing">Pricing</NavLink>
        </nav>
        <div className="nav-controls" ref={controls}>
          <div className="relative">
            <button type="button" className="credit-button" onClick={() => toggle("credits")}
              aria-label={userData ? `${userData.credits ?? 0} credits` : "Sign in to view credits"}
              aria-expanded={userData ? panel === "credits" : undefined}>
              <BsCoin aria-hidden="true" />{userData?.credits ?? 0}<span className="credit-word"> credits</span>
            </button>
            {panel === "credits" && userData && (
              <div className="nav-panel">
                <strong>Interview credits</strong>
                <p>{userData.credits ?? 0} available</p>
                <Link className="button button-primary mt-3" onClick={() => setPanel(null)} to="/pricing">Buy more credits</Link>
              </div>
            )}
          </div>
          {userData ? (
            <div className="relative">
              <button type="button" className="avatar-button" aria-label="Account"
                aria-expanded={panel === "account"} onClick={() => toggle("account")}>
                {userData.name?.slice(0, 1).toUpperCase() || "A"}
              </button>
              {panel === "account" && (
                <div className="nav-panel">
                  <strong className="break-words">{userData.name}</strong>
                  <Link className="nav-panel-action" onClick={() => setPanel(null)} to="/history">Interview history</Link>
                  <button type="button" className="nav-panel-action" onClick={handleLogout}>
                    <HiOutlineLogout aria-hidden="true" /> Sign out
                  </button>
                </div>
              )}
            </div>
          ) : <button type="button" className="button button-small button-primary" onClick={() => setShowAuth(true)}>Sign in</button>}
        </div>
      </div>
      {logoutError && <p role="alert" className="shell notice notice-error">{logoutError}</p>}
      {showAuth && <AuthModel onClose={() => setShowAuth(false)} />}
    </header>
  );
}
