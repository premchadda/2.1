import { Link, useNavigate, useParams } from "react-router-dom";
import QuestionDiscussions from "../../shared/components/QuestionDiscussions.jsx";

export default function QuestionDiscussionPage() {
  const { questionId } = useParams();
  const navigate = useNavigate();
  if (!questionId || !/^[A-Za-z0-9_-]{1,128}$/.test(questionId)) {
    return (
      <section className="p-8 text-center">
        <h1 className="text-xl font-bold">Discussion unavailable</h1>
        <Link to="/notifications" className="text-indigo-600 underline">
          Back to notifications
        </Link>
      </section>
    );
  }
  return (
    <section className="p-6">
      <h1 className="text-xl font-bold">Question discussion</h1>
      <Link to="/notifications" className="text-indigo-600 underline">
        Back to notifications
      </Link>
      <QuestionDiscussions
        key={questionId}
        questionId={questionId}
        isOpen
        onClose={() => navigate("/notifications", { replace: true })}
      />
    </section>
  );
}
