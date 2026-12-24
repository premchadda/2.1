import CurrentAffairs from "../study/CurrentAffairs";

/**
 * Legacy /blog route alias — merged into the unified Current Affairs & Articles hub
 * defaulting to the Blog & Articles tab.
 */
export default function Blog() {
  return <CurrentAffairs defaultTab="articles" />;
}
