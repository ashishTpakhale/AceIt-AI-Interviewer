import Brand from "../components/Brand";
import PageLayout from "../components/PageLayout";
import { FcGoogle } from "react-icons/fc";
import { signInWithPopup } from 'firebase/auth';
import { auth, provider } from '../utils/firebase';
import api from '../utils/api';
import { useDispatch } from 'react-redux';
import { useLocation, useNavigate } from 'react-router-dom';
import { setUserData } from '../redux/userSlice';
import { useState } from 'react';
function Auth({isModel = false}) {
    const dispatch = useDispatch()
    const navigate = useNavigate()
    const location = useLocation()
    const [pending, setPending] = useState(false)
    const [message, setMessage] = useState("")

    const handleGoogleAuth = async () => {
        if (pending) return
        setPending(true)
        setMessage("")
        try {
            const response = await signInWithPopup(auth,provider)
            const idToken = await response.user.getIdToken()
            const result = await api.post("/api/auth/google", { idToken })
            dispatch(setUserData(result.data))
            if (!isModel) {
                navigate(location.state?.returnTo || "/", { replace: true })
            }
        } catch (error) {
            setMessage(error.response?.data?.message || "Google sign-in failed. Please try again.")
        } finally {
            setPending(false)
        }
    }
    const content = (
      <section className="surface auth-content" aria-labelledby="sign-in-title">
        {!isModel && <Brand />}
        <h1 id="sign-in-title">Sign in to AceIt</h1>
        <p className="muted mt-4 mb-7">Start a mock interview, save your sessions, and revisit your feedback.</p>
        <button type="button" className="button button-secondary w-full" onClick={handleGoogleAuth} disabled={pending}>
          <FcGoogle size={20} aria-hidden="true" />
          {pending ? "Signing in…" : "Continue with Google"}
        </button>
        {message && <p role="alert" className="notice notice-error mt-4">{message}</p>}
      </section>
    );

    return isModel ? content : <PageLayout className="auth-layout">{content}</PageLayout>;
}

export default Auth;
