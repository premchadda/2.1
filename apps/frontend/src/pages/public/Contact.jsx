import { useState, useEffect } from "react";
import { logger } from "@trstprep/shared-config";
import { Helmet } from "react-helmet-async";
import { Mail, Phone, MapPin, Send, Loader2 } from "lucide-react";
import api from "../../shared/lib/api";
import { getErrorMessage } from "../../shared/lib/apiClient.js";

export default function Contact() {
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    subject: "",
    message: "",
  });
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingInfo, setLoadingInfo] = useState(true);
  const [error, setError] = useState("");
  const [contactInfo, setContactInfo] = useState({
    email: "",
    phone: "",
    address: "",
  });

  useEffect(() => {
    const controller = new AbortController();
    fetchContactInfo(controller.signal);
    return () => controller.abort();
  }, []);

  const fetchContactInfo = async (signal) => {
    try {
      const response = await api.get("/api/site-settings", { signal });
      if (signal?.aborted) return;
      if (response.data?.success && response.data?.data) {
        const settings = response.data.data;
        setContactInfo({
          email: settings.contactEmail || settings.supportEmail || "",
          phone: settings.contactPhone || settings.phone || "",
          address: settings.address || "",
        });
      }
    } catch (error) {
      if (error.name === "AbortError" || signal?.aborted) return;
      logger.error("Failed to fetch contact info:", error);
    } finally {
      if (!signal?.aborted) {
        setLoadingInfo(false);
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");

    try {
      const response = await api.post("/api/contact", formData);
      if (response.data?.success) {
        setSubmitted(true);
      } else {
        setError(
          response.data?.message || "Failed to send message. Please try again.",
        );
      }
    } catch (err) {
      setError(
        getErrorMessage(err) || "Failed to send message. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  };

  if (submitted) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-slate-950 flex items-center justify-center p-4">
        <div className="bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 rounded-xl shadow-lg p-6 sm:p-8 max-w-md w-full text-center animate-fadeIn">
          <div className="w-16 h-16 bg-green-100 dark:bg-green-950/60 rounded-full flex items-center justify-center mx-auto mb-4">
            <Send
              className="w-8 h-8 text-green-600 dark:text-green-400"
              aria-hidden="true"
            />
          </div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
            Message Sent!
          </h2>
          <p className="text-gray-600 dark:text-slate-400 mb-6">
            Thank you for contacting us. We&apos;ll get back to you within 24
            hours.
          </p>
          <button
            type="button"
            onClick={() => setSubmitted(false)}
            className="min-h-[40px] px-4 py-2 rounded-lg text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            Send another message
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-950 py-6 sm:py-8">
      <Helmet>
        <title>Contact Us | Trstprep</title>
        <meta
          name="description"
          content="Get in touch with Trstprep support team. We'd love to hear from you."
        />
        <meta property="og:title" content="Contact Us | Trstprep" />
        <meta
          property="og:description"
          content="Get in touch with Trstprep support team."
        />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>
      <div className="max-w-6xl mx-auto px-4">
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white text-center mb-2">
          Contact Us
        </h1>
        <p className="text-sm sm:text-base text-gray-600 dark:text-slate-400 text-center mb-6 sm:mb-8">
          We&apos;d love to hear from you. Send us a message!
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Contact Info */}
          <div className="bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 rounded-xl shadow-lg p-5 sm:p-6">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-5">
              Get in Touch
            </h2>
            {loadingInfo ? (
              <div
                role="status"
                aria-busy="true"
                aria-label="Loading contact details"
                className="space-y-5"
              >
                <span className="sr-only">Loading contact details...</span>
                {[1, 2, 3].map((row) => (
                  <div
                    key={`contact-info-skel-${row}`}
                    className="flex items-start gap-4"
                  >
                    <div
                      className="w-11 h-11 rounded-lg skeleton-enhanced flex-shrink-0"
                      aria-hidden="true"
                    />
                    <div className="flex-1 min-w-0 space-y-2 pt-0.5">
                      <div
                        className="h-4 w-20 rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                      <div
                        className="h-4 w-48 max-w-full rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex items-start gap-4">
                  <div className="w-11 h-11 bg-indigo-100 dark:bg-indigo-950/60 rounded-lg flex items-center justify-center flex-shrink-0">
                    <Mail
                      className="w-5 h-5 text-indigo-600 dark:text-indigo-400"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-medium text-gray-900 dark:text-white">
                      Email
                    </h3>
                    <p className="text-sm sm:text-base text-gray-600 dark:text-slate-400 break-words">
                      {contactInfo.email || "Not available"}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-4">
                  <div className="w-11 h-11 bg-indigo-100 dark:bg-indigo-950/60 rounded-lg flex items-center justify-center flex-shrink-0">
                    <Phone
                      className="w-5 h-5 text-indigo-600 dark:text-indigo-400"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-medium text-gray-900 dark:text-white">
                      Phone
                    </h3>
                    <p className="text-sm sm:text-base text-gray-600 dark:text-slate-400 font-mono tabular-nums break-words">
                      {contactInfo.phone || "Not available"}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-4">
                  <div className="w-11 h-11 bg-indigo-100 dark:bg-indigo-950/60 rounded-lg flex items-center justify-center flex-shrink-0">
                    <MapPin
                      className="w-5 h-5 text-indigo-600 dark:text-indigo-400"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-medium text-gray-900 dark:text-white">
                      Address
                    </h3>
                    <p className="text-sm sm:text-base text-gray-600 dark:text-slate-400 break-words">
                      {contactInfo.address || "Not available"}
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Contact Form */}
          <div className="bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 rounded-xl shadow-lg p-5 sm:p-6">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-5">
              Send a Message
            </h2>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="name"
                  className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1"
                >
                  Name
                </label>
                <input
                  id="name"
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) =>
                    setFormData({ ...formData, name: e.target.value })
                  }
                  className="w-full min-h-[42px] px-4 py-2 bg-white dark:bg-slate-800 border border-gray-300 dark:border-slate-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                  placeholder="Your name"
                />
              </div>
              <div>
                <label
                  htmlFor="email"
                  className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1"
                >
                  Email
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  value={formData.email}
                  onChange={(e) =>
                    setFormData({ ...formData, email: e.target.value })
                  }
                  className="w-full min-h-[42px] px-4 py-2 bg-white dark:bg-slate-800 border border-gray-300 dark:border-slate-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                  placeholder="your@email.com"
                />
              </div>
              <div>
                <label
                  htmlFor="subject"
                  className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1"
                >
                  Subject
                </label>
                <select
                  id="subject"
                  required
                  value={formData.subject}
                  onChange={(e) =>
                    setFormData({ ...formData, subject: e.target.value })
                  }
                  className="w-full min-h-[42px] px-4 py-2 bg-white dark:bg-slate-800 border border-gray-300 dark:border-slate-700 text-gray-900 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                >
                  <option value="">Select a topic</option>
                  <option value="general">General Inquiry</option>
                  <option value="support">Technical Support</option>
                  <option value="billing">Billing Question</option>
                  <option value="partnership">Partnership</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="message"
                  className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1"
                >
                  Message
                </label>
                <textarea
                  id="message"
                  required
                  rows={4}
                  value={formData.message}
                  onChange={(e) =>
                    setFormData({ ...formData, message: e.target.value })
                  }
                  className="w-full px-4 py-2.5 bg-white dark:bg-slate-800 border border-gray-300 dark:border-slate-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
                  placeholder="How can we help you?"
                />
              </div>
              {error && (
                <div
                  className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 rounded-lg text-red-600 dark:text-red-400 text-sm"
                  role="alert"
                >
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 px-6 py-3 bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700 transition-colors motion-reduce:transition-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
              >
                {loading ? (
                  <Loader2
                    className="w-5 h-5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Send className="w-5 h-5" aria-hidden="true" />
                )}
                {loading ? "Sending..." : "Send Message"}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
