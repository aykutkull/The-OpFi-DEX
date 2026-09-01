import { NextResponse } from 'next/server';

// Type definitions for chat messages
interface ChatMessage {
    role: 'user' | 'assistant' | 'system' | 'model';
    content: string;
}

interface RequestBody {
    messages?: ChatMessage[];
    message?: string;
    systemInstruction?: string;
}

export async function POST(req: Request) {
    try {
        // 1. Read the API key purely from server-side environment variables
        // CRITICAL: process.env.GEMINI_API_KEY is never exposed to the client
        const apiKey = process.env.GEMINI_API_KEY;

        if (!apiKey) {
            return NextResponse.json(
                {
                    error: 'Server configuration error: GEMINI_API_KEY is not defined in server environment variables (.env.local).',
                },
                { status: 500 }
            );
        }

        // 2. Parse and validate the incoming request body
        const body: RequestBody = await req.json();

        let messageHistory: ChatMessage[] = [];

        if (Array.isArray(body.messages) && body.messages.length > 0) {
            messageHistory = body.messages;
        } else if (typeof body.message === 'string' && body.message.trim().length > 0) {
            messageHistory = [{ role: 'user', content: body.message.trim() }];
        } else {
            return NextResponse.json(
                { error: 'Invalid request: "messages" array or "message" string is required.' },
                { status: 400 }
            );
        }

        // 3. Separate system instructions if any, and format for Gemini API
        let systemInstructionText = body.systemInstruction || '';
        const formattedContents: Array<{
            role: 'user' | 'model';
            parts: Array<{ text: string }>;
        }> = [];

        for (const msg of messageHistory) {
            if (!msg.content || typeof msg.content !== 'string') continue;

            if (msg.role === 'system') {
                systemInstructionText += (systemInstructionText ? '\n' : '') + msg.content;
            } else {
                formattedContents.push({
                    role: msg.role === 'assistant' || msg.role === 'model' ? 'model' : 'user',
                    parts: [{ text: msg.content }],
                });
            }
        }

        if (formattedContents.length === 0) {
            return NextResponse.json(
                { error: 'No valid user or assistant messages found.' },
                { status: 400 }
            );
        }

        // 4. Prepare the Gemini API payload
        const model = process.env.GEMINI_MODEL || 'gemini-1.5-flash';
        const geminiEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

        const payload: Record<string, unknown> = {
            contents: formattedContents,
            generationConfig: {
                temperature: 0.7,
                topK: 40,
                topP: 0.95,
                maxOutputTokens: 2048,
            },
        };

        if (systemInstructionText) {
            payload.systemInstruction = {
                parts: [{ text: systemInstructionText }],
            };
        }

        // 5. Call Google Gemini REST API from server-side
        const response = await fetch(geminiEndpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
        });

        if (!response.ok) {
            const errorData = await response.json().catch(() => null);
            const errorMessage =
                errorData?.error?.message || `Gemini API responded with status ${response.status} (${response.statusText})`;
            
            console.error('Gemini API Error:', errorMessage);
            return NextResponse.json(
                { error: errorMessage },
                { status: response.status >= 400 && response.status < 600 ? response.status : 500 }
            );
        }

        const data = await response.json();

        // 6. Extract the generated text from the response
        const candidate = data.candidates?.[0];
        const replyText =
            candidate?.content?.parts?.[0]?.text ||
            (candidate?.finishReason === 'SAFETY'
                ? 'Response blocked by Gemini safety filters.'
                : 'No response content was generated.');

        return NextResponse.json({
            reply: replyText,
            role: 'assistant',
            usage: data.usageMetadata,
        });
    } catch (error: unknown) {
        console.error('API Route Error in /api/chat:', error);
        const message = error instanceof Error ? error.message : 'Internal Server Error';
        return NextResponse.json(
            { error: message },
            { status: 500 }
        );
    }
}
