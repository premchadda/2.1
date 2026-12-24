import HelpCenter from "./HelpCenter";

/**
 * Legacy /contact route alias — merged into the unified Help, About & Support hub.
 */
export default function Contact() {
  return <HelpCenter defaultTab="contact" />;
}
