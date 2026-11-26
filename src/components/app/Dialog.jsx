'use client';
import Modal from '../ui/Modal';

// Confirmation / information dialog for workspace pages. Same API as ui/Modal (open, onClose, title, description, footer, size, …);
// kept at this path so existing imports keep working.
export default function Dialog(props) {
  return <Modal {...props} />;
}
