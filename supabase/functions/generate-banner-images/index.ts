import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.76.1";
import { c0mputeEnabled } from "../_shared/c0mpute.ts";
import { pollC0mputeImage, startC0mputeImage } from "../_shared/c0mputeImage.ts";
import { isInternalUrl, publicStorageUrl } from "../_shared/listingAssets.ts";

// Banner options for a news post, drawn on c0mpute. An image takes a worker about
// two minutes, longer than one edge request may live, so the first call queues the
// jobs and returns {jobIds}; the page re-posts {jobIds} and each call returns the
// {images} that finished since the last one and the {jobIds} still being drawn.
const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

Deno.serve(async (req: Request) => {
  try {
    if (req.method === "OPTIONS") {
      return new Response(null, {
        status: 200,
        headers: corsHeaders,
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const adminEmail = Deno.env.get('ADMIN_EMAIL')!;

    const { title, email, jobIds } = await req.json();

    if (!email || email !== adminEmail) {
      return new Response(
        JSON.stringify({ error: 'Forbidden: Admin access required' }),
        {
          status: 403,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    if (!title || typeof title !== 'string') {
      return new Response(
        JSON.stringify({ error: 'Title is required' }),
        {
          status: 400,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
          },
        }
      );
    }

    const reply = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });

    if (!c0mputeEnabled()) {
      return reply({ error: 'Banner images are unavailable (c0mpute is disabled)' }, 503);
    }

    if (jobIds === undefined) {
      const imagePrompts = [
        `Wide modern, professional artwork for a tech blog post about: ${title}. Clean design, technology theme, minimalist style, full bleed to every edge, no border, no text`,
        `Abstract, colorful artwork representing: ${title}. Modern design, gradient colors, professional look, suitable for a tech blog, full bleed to every edge, no border, no text`,
        `Sleek artwork with geometric shapes and tech elements for article: ${title}. Contemporary style, blue and neutral tones, full bleed to every edge, no border, no text`,
      ];
      const started: string[] = [];
      let lastError = '';
      for (const prompt of imagePrompts) {
        try {
          started.push(await startC0mputeImage(prompt));
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          console.error('Banner job did not start:', lastError);
        }
      }
      if (started.length === 0) return reply({ error: `Banner images could not start: ${lastError}` }, 502);
      return reply({ images: [], jobIds: started });
    }

    if (!Array.isArray(jobIds) || jobIds.length > 3 || !jobIds.every((id) => typeof id === 'string')) {
      return reply({ error: 'jobIds must be up to 3 job ids' }, 400);
    }

    const supabase = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const images: string[] = [];
    const pending: string[] = [];
    const errors: string[] = [];
    for (const id of jobIds as string[]) {
      const poll = await pollC0mputeImage(id);
      if (poll.state === 'pending') {
        pending.push(id);
        continue;
      }
      if (poll.state === 'failed') {
        console.error('Banner job failed:', id, poll.error);
        errors.push(poll.error);
        continue;
      }
      const fileName = `${id}.${EXTENSIONS[poll.type]}`;
      const { error: uploadError } = await supabase.storage
        .from('news-banners')
        .upload(fileName, poll.bytes, { contentType: poll.type, upsert: true });
      if (uploadError) {
        console.error('Storage upload error:', uploadError);
        errors.push('could not save the image');
        continue;
      }

      const { data: { publicUrl } } = supabase.storage.from('news-banners').getPublicUrl(fileName);
      // getPublicUrl uses SUPABASE_URL, which inside this container is the
      // Docker-internal gateway. Return the public host, or nothing.
      const shareable = publicStorageUrl(publicUrl, Deno.env.get('SUPABASE_PUBLIC_URL') ?? Deno.env.get('API_EXTERNAL_URL'));
      if (isInternalUrl(shareable)) {
        console.error('No public storage URL for banner (set SUPABASE_PUBLIC_URL):', fileName);
        errors.push('the image has no public address');
        continue;
      }
      images.push(shareable);
    }
    return reply({ images, jobIds: pending, errors });
  } catch (error) {
    console.error('Unexpected error:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      {
        status: 500,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
        },
      }
    );
  }
});
