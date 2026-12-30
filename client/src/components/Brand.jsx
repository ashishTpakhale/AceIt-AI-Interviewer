import { BsSoundwave } from "react-icons/bs";
import { Link } from "react-router-dom";

export default function Brand() {
  return (
    <Link to="/" className="brand" aria-label="AceIt home">
      <span className="brand-mark"><BsSoundwave aria-hidden="true" /></span>
      <span>AceIt<span className="brand-period">.</span></span>
    </Link>
  );
}
