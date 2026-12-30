import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="page">
      <h1>Nothing at this address</h1>
      <p className="empty">
        The page does not exist. <Link to="/">Go to the overview</Link>.
      </p>
    </div>
  );
}
