import { Link } from "react-router-dom";
import Brand from "./Brand";

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="shell footer-inner">
        <Brand />
        <p>Interview practice and feedback</p>
        <nav aria-label="Footer navigation">
          <Link to="/interview">Practice</Link>
          <Link to="/history">History</Link>
          <Link to="/pricing">Pricing</Link>
        </nav>
      </div>
    </footer>
  );
}
