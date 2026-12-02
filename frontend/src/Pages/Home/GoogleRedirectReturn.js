import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { finishGoogleRedirect } from "./googleSignIn";
import { getSignInErrorMessage } from "./firebaseConfig";

export default function GoogleRedirectReturn() {
  const navigate = useNavigate();
  useEffect(() => {
    let active = true;
    const result = finishGoogleRedirect();
    result?.then(path => {
      if (active) navigate(path, { replace: true });
    }).catch(error => {
      if (active) window.alert(getSignInErrorMessage(error));
    });
    return () => { active = false; };
  }, [navigate]);
  return null;
}
