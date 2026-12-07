// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

/**
 * SECURITY-CRITICAL: This regex is the primary defense against attribute injection.
 *
 * The pattern [\w/?=.-]+ restricts embed IDs to safe characters only.
 * This blocks dangerous characters like " < > ' ; ( ) { } ` that could
 * break out of HTML attribute context.
 *
 * If an embedder extracts a malicious ID (e.g., from a crafted URL),
 * this regex will fail to match, leaving the embed marker as harmless
 * plain text instead of converting it to HTML.
 *
 * DO NOT modify this regex without security review.
 * See: Issue #802, MR #815, MR #816 for security testing context.
 */
const SAFE_EMBED_ID_PATTERN = /^ ([\w/?=.-]+) ([a-z0-9]+) ~~~/;

const EMBED_MARKER_OPEN = '~~~ embed:';

// Fix wzorowany na @hiveio/content-renderer 2.3.2: a marker counts only with the per-document token
// and outside of a tag, so "~~~ embed:" typed by the author stays plain text.
function endsInsideTag(html: string): boolean {
    return html.lastIndexOf('<') > html.lastIndexOf('>');
}

export abstract class AbstractEmbedder {
    public abstract type: string;

    /**
     * Extracts metadata from a text node that represents an embed.
     * This method should analyze the provided text node and return the necessary
     * information to create an embed marker and process the embed later.
     *
     * @param textNode - The text node containing embed information
     * @returns EmbedMetadata object containing id, url, and optional image/link,
     *          or undefined if the node is not a valid embed for this embedder
     */
    public abstract getEmbedMetadata(textNode: Text): EmbedMetadata | undefined;

    /**
     * Process an embed with the given ID and size constraints.
     * This method should be implemented by concrete embedders to handle their specific embed types.
     *
     * @param id - The unique identifier of the embed to process
     * @param size - Object containing width and height dimensions for the embed
     * @returns HTML string representation of the processed embed
     */
    public abstract processEmbed(id: string, size: {width: number; height: number}): string;

    /**
     * Creates a standardized embed marker string for a given embed ID and type.
     * These markers are used to identify where embeds should be inserted in the text.
     *
     * @param id - The unique identifier for the embed
     * @param type - The type of embed (e.g., 'youtube', 'vimeo', etc.)
     * @param token - Per-document token from AssetEmbedder.startDocument()
     * @returns A formatted string in the format "~~~ embed:${token} ${id} ${type} ~~~"
     */
    public static getEmbedMarker(id: string, type: string, token: string) {
        return `${EMBED_MARKER_OPEN}${token} ${id} ${type} ~~~`;
    }

    /**
     * Process and insert all embeds found in the input text using the provided embedders.
     * Only markers carrying the given token, outside of a tag and with a registered type are
     * replaced; every other occurrence of the token is dropped, so the output never contains it.
     *
     * @param embedders - Array of embedder instances that can process different types of embeds
     * @param input - The input text containing embed markers
     * @param size - Object containing width and height dimensions for the embed
     * @param token - Per-document marker token; undefined returns the input unchanged
     * @returns The text with all embed markers replaced with their processed content
     */
    public static insertAllEmbeds(
        embedders: AbstractEmbedder[],
        input: string,
        size: {width: number; height: number},
        token: string | undefined
    ): string {
        if (!token || !input.includes(token)) return input;

        const sections = input.split(token);
        let output = sections[0] ?? '';

        for (const section of sections.slice(1)) {
            if (output.endsWith(EMBED_MARKER_OPEN) && !endsInsideTag(output)) {
                const match = section.match(SAFE_EMBED_ID_PATTERN);
                const embedder = match ? embedders.find((candidate) => candidate.type === match[2]) : undefined;
                if (match && embedder) {
                    output = output.slice(0, -EMBED_MARKER_OPEN.length) + embedder.processEmbed(match[1], size);
                    output += section.slice(match[0].length);
                    continue;
                }
            }
            output += section;
        }
        while (output.includes(token)) output = output.split(token).join('');
        return output;
    }
}

export interface EmbedMetadata {
    /** The ID of the embed which will be used later on to convert it into rich embed */
    id: string;
    /** The URL from which the embed takes its source */
    url: string;
    /** Optional image to be used as a thumbnail */
    image?: string;
    /** Optional link detected */
    link?: string;
}
