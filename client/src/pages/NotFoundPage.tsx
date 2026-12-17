import { Link } from "react-router-dom";

export function NotFoundPage() {
  return (
    <div className="wcpss-card">
      <div className="wcpss-card__head">
        <div className="wcpss-card__title">Page not found</div>
      </div>
      <div className="wcpss-card__body">
        <p>That screen is not built yet.</p>
        <p style={{ marginTop: 12 }}>
          <Link className="wcpss-btn" to="/submissions">
            Back to submissions
          </Link>
        </p>
      </div>
    </div>
  );
}
