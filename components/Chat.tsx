'use client';

import React, { useState, useRef, useEffect, FormEvent, KeyboardEvent } from 'react';

export interface Message {
    id: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    timestamp: Date;
}

interface ChatProps {
    className?: string;
    initialSystemPrompt?: string;
    placeholder?: string;
}

export function Chat({
    className = '',
    initialSystemPrompt = 'You are a helpful and knowledgeable AI assistant.',
    placeholder = 'Ask a question or type a message...',
}: ChatProps) {
    const [messages, setMessages] = useState<Message[]>([]);
    const [input, setInput] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const messagesEndRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    // Auto-scroll to bottom of message list
    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    };

    useEffect(() => {
        scrollToBottom();
    }, [messages, isLoading]);

    // Handle form submit
    const handleSubmit = async (e?: FormEvent) => {
        if (e) e.preventDefault();

        const trimmedInput = input.trim();
        if (!trimmedInput || isLoading) return;

        const userMessage: Message = {
            id: `user-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
            role: 'user',
            content: trimmedInput,
            timestamp: new Date(),
        };

        // Optimistically add user message to chat UI
        const updatedMessages = [...messages, userMessage];
        setMessages(updatedMessages);
        setInput('');
        setError(null);
        setIsLoading(true);

        try {
            // Frontend communicates ONLY via our backend route /api/chat
            // No direct AI SDK imports or client-side API keys
            const response = await fetch('/api/chat', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    messages: updatedMessages.map(({ role, content }) => ({ role, content })),
                    systemInstruction: initialSystemPrompt,
                }),
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || `Server responded with status ${response.status}`);
            }

            const assistantMessage: Message = {
                id: `assistant-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
                role: 'assistant',
                content: data.reply || 'No response received.',
                timestamp: new Date(),
            };

            setMessages((prev) => [...prev, assistantMessage]);
        } catch (err: unknown) {
            const errorMessage = err instanceof Error ? err.message : 'An unexpected error occurred.';
            setError(errorMessage);
        } finally {
            setIsLoading(false);
            if (textareaRef.current) {
                textareaRef.current.style.height = 'auto';
            }
        }
    };

    // Support Enter to submit (Shift+Enter for newline)
    const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSubmit();
        }
    };

    const handleClearChat = () => {
        setMessages([]);
        setError(null);
    };

    return (
        <div className={`chat-container ${className}`} style={chatStyles.container}>
            {/* Chat Header */}
            <div style={chatStyles.header}>
                <div style={chatStyles.headerTitle}>
                    <span style={chatStyles.statusDot}></span>
                    <h3>AI Assistant</h3>
                </div>
                {messages.length > 0 && (
                    <button
                        type="button"
                        onClick={handleClearChat}
                        style={chatStyles.clearButton}
                        title="Clear conversation"
                    >
                        Clear
                    </button>
                )}
            </div>

            {/* Chat Messages List */}
            <div style={chatStyles.messagesList}>
                {messages.length === 0 ? (
                    <div style={chatStyles.emptyState}>
                        <div style={chatStyles.emptyIcon}>🤖</div>
                        <p style={chatStyles.emptyText}>How can I help you today?</p>
                        <span style={chatStyles.emptySubtext}>
                            Powered by server-side Gemini API route
                        </span>
                    </div>
                ) : (
                    messages.map((msg) => (
                        <div
                            key={msg.id}
                            style={{
                                ...chatStyles.messageWrapper,
                                justifyContent: msg.role === 'user' ? 'flex-end' : 'flex-start',
                            }}
                        >
                            <div
                                style={{
                                    ...chatStyles.messageBubble,
                                    ...(msg.role === 'user' ? chatStyles.userBubble : chatStyles.assistantBubble),
                                }}
                            >
                                <div style={chatStyles.messageContent}>
                                    {msg.content}
                                </div>
                                <span style={chatStyles.timestamp}>
                                    {msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                            </div>
                        </div>
                    ))
                )}

                {/* Loading indicator */}
                {isLoading && (
                    <div style={{ ...chatStyles.messageWrapper, justifyContent: 'flex-start' }}>
                        <div style={{ ...chatStyles.messageBubble, ...chatStyles.assistantBubble, ...chatStyles.loadingBubble }}>
                            <span style={chatStyles.typingDot}></span>
                            <span style={{ ...chatStyles.typingDot, animationDelay: '0.2s' }}></span>
                            <span style={{ ...chatStyles.typingDot, animationDelay: '0.4s' }}></span>
                        </div>
                    </div>
                )}

                <div ref={messagesEndRef} />
            </div>

            {/* Error Banner */}
            {error && (
                <div style={chatStyles.errorBanner}>
                    <span>⚠️ {error}</span>
                    <button onClick={() => setError(null)} style={chatStyles.errorClose}>✕</button>
                </div>
            )}

            {/* Chat Input Area */}
            <form onSubmit={handleSubmit} style={chatStyles.inputContainer}>
                <textarea
                    ref={textareaRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={placeholder}
                    rows={1}
                    disabled={isLoading}
                    style={chatStyles.textarea}
                />
                <button
                    type="submit"
                    disabled={isLoading || !input.trim()}
                    style={{
                        ...chatStyles.sendButton,
                        opacity: isLoading || !input.trim() ? 0.5 : 1,
                        cursor: isLoading || !input.trim() ? 'not-allowed' : 'pointer',
                    }}
                >
                    {isLoading ? '...' : 'Send'}
                </button>
            </form>
        </div>
    );
}

// Inline styles for zero-dependency standalone styling
const chatStyles: Record<string, React.CSSProperties> = {
    container: {
        display: 'flex',
        flexDirection: 'column',
        height: '600px',
        maxWidth: '750px',
        width: '100%',
        margin: '0 auto',
        borderRadius: '16px',
        backgroundColor: '#12141a',
        border: '1px solid #232733',
        overflow: 'hidden',
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.4)',
        fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        color: '#f0f2f5',
    },
    header: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '16px 20px',
        backgroundColor: '#181b24',
        borderBottom: '1px solid #232733',
    },
    headerTitle: {
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
    },
    statusDot: {
        width: '10px',
        height: '10px',
        borderRadius: '50%',
        backgroundColor: '#10b981',
        boxShadow: '0 0 8px #10b981',
    },
    clearButton: {
        background: 'transparent',
        border: '1px solid #374151',
        color: '#9ca3af',
        borderRadius: '6px',
        padding: '6px 12px',
        fontSize: '12px',
        cursor: 'pointer',
        transition: 'all 0.2s',
    },
    messagesList: {
        flex: 1,
        overflowY: 'auto',
        padding: '20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
    },
    emptyState: {
        margin: 'auto',
        textAlign: 'center',
        color: '#6b7280',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '8px',
    },
    emptyIcon: {
        fontSize: '36px',
    },
    emptyText: {
        fontSize: '18px',
        fontWeight: 600,
        color: '#e5e7eb',
        margin: 0,
    },
    emptySubtext: {
        fontSize: '13px',
        color: '#9ca3af',
    },
    messageWrapper: {
        display: 'flex',
        width: '100%',
    },
    messageBubble: {
        maxWidth: '75%',
        padding: '12px 16px',
        borderRadius: '16px',
        lineHeight: 1.5,
        wordBreak: 'break-word',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
    },
    userBubble: {
        backgroundColor: '#2563eb',
        color: '#ffffff',
        borderBottomRightRadius: '4px',
    },
    assistantBubble: {
        backgroundColor: '#1f2430',
        color: '#e5e7eb',
        borderBottomLeftRadius: '4px',
        border: '1px solid #2d3342',
    },
    messageContent: {
        fontSize: '14px',
        whiteSpace: 'pre-wrap',
    },
    timestamp: {
        fontSize: '10px',
        opacity: 0.6,
        alignSelf: 'flex-end',
    },
    loadingBubble: {
        display: 'flex',
        flexDirection: 'row',
        gap: '6px',
        padding: '16px 20px',
        alignItems: 'center',
    },
    typingDot: {
        width: '8px',
        height: '8px',
        borderRadius: '50%',
        backgroundColor: '#9ca3af',
        display: 'inline-block',
    },
    errorBanner: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '10px 16px',
        backgroundColor: '#7f1d1d',
        color: '#fecaca',
        fontSize: '13px',
        borderTop: '1px solid #991b1b',
    },
    errorClose: {
        background: 'none',
        border: 'none',
        color: '#fecaca',
        cursor: 'pointer',
        fontSize: '14px',
    },
    inputContainer: {
        display: 'flex',
        gap: '10px',
        padding: '16px',
        backgroundColor: '#181b24',
        borderTop: '1px solid #232733',
        alignItems: 'flex-end',
    },
    textarea: {
        flex: 1,
        backgroundColor: '#0f1117',
        border: '1px solid #2d3342',
        borderRadius: '10px',
        padding: '12px 14px',
        color: '#f3f4f6',
        fontSize: '14px',
        resize: 'none',
        outline: 'none',
        fontFamily: 'inherit',
        maxHeight: '120px',
    },
    sendButton: {
        backgroundColor: '#2563eb',
        color: '#ffffff',
        border: 'none',
        borderRadius: '10px',
        padding: '12px 20px',
        fontWeight: 600,
        fontSize: '14px',
        transition: 'background-color 0.2s',
    },
};
