import NotFoundView from '../components/NotFoundView';

// Shown for any address that has no page. It sits inside the normal site layout, so the navbar and footer stay available.
export default function NotFound() {
  return <NotFoundView />;
}
