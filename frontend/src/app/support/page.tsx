"use client";

import { useState, useEffect } from "react";
import { Mail } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/app/contexts/AuthContext";
import { FieldLabel } from "@/app/components/ui/form-field";
import { NoticeCardUI, noticeActionClassName } from "@mike/ui";
import { notifyError, notifySuccess } from "@/app/lib/userFacingError";
import {
    SUPPORT_EMAIL,
    buildSupportDraft,
    openSupportDraft,
    type SupportDraft,
    type SupportRequestType,
} from "./supportDraft";

export default function SupportPage() {
    const router = useRouter();
    const { user, isAuthenticated, authLoading } = useAuth();

    useEffect(() => {
        if (!authLoading && !isAuthenticated) {
            router.push("/");
        }
    }, [authLoading, isAuthenticated, router]);
    const [feedbackType, setFeedbackType] =
        useState<SupportRequestType>("question");
    const [subject, setSubject] = useState("");
    const [message, setMessage] = useState("");
    const [link, setLink] = useState("");
    // The draft last handed to the email app. Mike sends nothing itself:
    // there is no support route on the server and no outgoing mail service.
    const [draft, setDraft] = useState<SupportDraft | null>(null);

    const feedbackTypes: {
        value: SupportRequestType;
        label: string;
        description: string;
    }[] = [
        {
            value: "bug",
            label: "Bug Report",
            description: "Report something that isn't working",
        },
        {
            value: "feature",
            label: "Feature Request",
            description: "Suggest a new feature or improvement",
        },
        {
            value: "question",
            label: "Question",
            description: "Ask a question about using Mike",
        },
        {
            value: "other",
            label: "Other",
            description: "General feedback or other inquiries",
        },
    ];

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const next = buildSupportDraft({
            type: feedbackType,
            subject,
            message,
            link: feedbackType === "bug" ? link : undefined,
            accountEmail: user?.email,
        });
        setDraft(next);
        openSupportDraft(next.href);
    };

    const copyMessage = (text: string) =>
        // Inside the promise, so a browser without clipboard access reports
        // it like any other failure.
        Promise.resolve()
            .then(() => navigator.clipboard.writeText(text))
            .then(
                () => notifySuccess("Message copied"),
                (err) => notifyError(err, { action: "copy the message" }),
            );

    return (
        <div className="w-full flex flex-col px-6 h-full">
            <div className="w-full max-w-4xl m-auto flex flex-col h-full">
                {/* Fixed Header Section */}
                <div className="flex-shrink-0 pt-6 md:pt-10 pb-0">
                    <div className="mb-5">
                        <h1 className="text-4xl font-medium font-eb-garamond text-gray-900 mb-3">
                            Support
                        </h1>
                    </div>
                </div>

                {/* Form Container */}
                <div className="flex-1 overflow-y-auto pb-6">
                    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
                        <form onSubmit={handleSubmit} className="space-y-6">
                            {/* Feedback Type Selection */}
                            <div>
                                <FieldLabel as="p">
                                    What can we help you with?
                                </FieldLabel>
                                <div className="grid grid-cols-2 gap-3">
                                    {feedbackTypes.map((type) => (
                                        <button
                                            key={type.value}
                                            type="button"
                                            aria-pressed={
                                                feedbackType === type.value
                                            }
                                            onClick={() =>
                                                setFeedbackType(type.value)
                                            }
                                            className={`p-4 rounded-lg border-2 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${
                                                feedbackType === type.value
                                                    ? "border-blue-600 bg-blue-50"
                                                    : "border-gray-200 hover:border-gray-300"
                                            }`}
                                        >
                                            <div
                                                className={`font-medium ${
                                                    feedbackType === type.value
                                                        ? "text-blue-700"
                                                        : "text-gray-900"
                                                }`}
                                            >
                                                {type.label}
                                            </div>
                                            <div className="text-xs text-gray-500 mt-1">
                                                {type.description}
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Link (for bugs) */}
                            {feedbackType === "bug" && (
                                <div>
                                    <FieldLabel htmlFor="link">
                                        Link to issue (optional)
                                    </FieldLabel>
                                    <input
                                        type="url"
                                        id="link"
                                        value={link}
                                        onChange={(e) =>
                                            setLink(e.target.value)
                                        }
                                        placeholder="https://mikeoss.com/..."
                                        className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                                    />
                                    <p className="text-xs text-gray-500 mt-1">
                                        If the bug is in a chat, mouseover the
                                        chat in the sidebar, click the dots,
                                        then click share and paste the link
                                        here.
                                    </p>
                                </div>
                            )}

                            {/* Subject */}
                            <div>
                                <FieldLabel htmlFor="subject">
                                    Subject
                                </FieldLabel>
                                <input
                                    type="text"
                                    id="subject"
                                    value={subject}
                                    onChange={(e) => setSubject(e.target.value)}
                                    maxLength={200}
                                    className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
                                    required
                                />
                            </div>

                            {/* Message */}
                            <div>
                                <FieldLabel htmlFor="message">
                                    Message
                                </FieldLabel>
                                <textarea
                                    id="message"
                                    value={message}
                                    onChange={(e) => setMessage(e.target.value)}
                                    placeholder="Please describe your question, issue, or suggestion in detail..."
                                    rows={5}
                                    className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all resize-none"
                                    required
                                />
                            </div>

                            {/* Where the message goes */}
                            <p className="text-sm text-gray-500">
                                Open email draft opens a draft to{" "}
                                <a
                                    href={`mailto:${SUPPORT_EMAIL}`}
                                    className="font-medium text-gray-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-sm select-all"
                                >
                                    {SUPPORT_EMAIL}
                                </a>{" "}
                                in your email app. Nothing is sent until you
                                send it from there.
                                {user?.email && (
                                    <>
                                        {" "}
                                        The draft includes your account email,{" "}
                                        <span className="font-medium [overflow-wrap:anywhere]">
                                            {user.email}
                                        </span>
                                        .
                                    </>
                                )}
                            </p>

                            {draft && (
                                <NoticeCardUI
                                    role="status"
                                    tone="info"
                                    title="Finish in your email app"
                                    message={
                                        <>
                                            Nothing has been sent yet. Your
                                            email app should show a draft to{" "}
                                            {SUPPORT_EMAIL}: check it and
                                            press Send there. If no draft
                                            opened, copy your message and
                                            email it to {SUPPORT_EMAIL}.
                                            {draft.shortened &&
                                                " Your message was too long for an email link, so the draft has only the start of it: copy the full message and paste it into the draft."}
                                        </>
                                    }
                                    onDismiss={() => setDraft(null)}
                                    dismissLabel="Dismiss notice"
                                    actions={
                                        <>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    void copyMessage(draft.text)
                                                }
                                                className={noticeActionClassName(
                                                    "secondary",
                                                )}
                                            >
                                                Copy message
                                            </button>
                                            <a
                                                href={draft.href}
                                                className={noticeActionClassName()}
                                            >
                                                Open the draft again
                                            </a>
                                        </>
                                    }
                                />
                            )}

                            {/* Submit Button */}
                            <button
                                type="submit"
                                disabled={!subject.trim() || !message.trim()}
                                className="w-full py-3 px-4 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors font-medium flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                            >
                                <Mail className="h-4 w-4" aria-hidden="true" />
                                <span>Open email draft</span>
                            </button>
                        </form>
                    </div>
                </div>
            </div>
        </div>
    );
}
