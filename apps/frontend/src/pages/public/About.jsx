import HelpCenter from "./HelpCenter";

/**
 * Legacy /about route alias — merged into the unified Help, About & Support hub.
 */
export default function About() {
  return <HelpCenter defaultTab="about" />;
}
