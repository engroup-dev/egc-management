import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabaseClient";
import { api, API_ENABLED } from "../../lib/apiClient";
import { publicFileUrl, removeFromBucket, uploadToBucket } from "../../lib/fileStorage";
import {
  HeroSlideAltFormValues,
  HeroSlideFormValues,
} from "../../types/schema/website/heroSlide.schema";

export interface HeroSlide {
  id: string;
  alt_ar: string;
  alt_en: string;
  is_active: boolean;
  sort_order: number;
  storage_path: string;
  created_at: string;
}

const HERO_SLIDES_QUERY_KEY = ["website", "hero-slides"];
const BUCKET = "site-media";
const FOLDER = "hero-slides";

export const getHeroSlideUrl = (storagePath: string) =>
  publicFileUrl(BUCKET, storagePath);

const fetchHeroSlides = async (): Promise<HeroSlide[]> => {
  if (API_ENABLED) {
    // Ordered sort_order asc on the server.
    return (await api.get<{ data: HeroSlide[] }>("/website/hero-slides")).data ?? [];
  }
  const { data, error } = await supabase
    .schema("website")
    .from("hero_slides")
    .select("*")
    .order("sort_order", { ascending: true });

  if (error) throw new Error(error.message);
  return data ?? [];
};

const createHeroSlide = async (
  values: HeroSlideFormValues,
): Promise<HeroSlide> => {
  let lastSlide: { sort_order: number } | null = null;
  if (API_ENABLED) {
    // The list is ordered sort_order asc, so the last row is the highest.
    const slides =
      (await api.get<{ data: HeroSlide[] }>("/website/hero-slides")).data ?? [];
    lastSlide = slides.length ? slides[slides.length - 1] : null;
  } else {
    const { data, error: fetchError } = await supabase
      .schema("website")
      .from("hero_slides")
      .select("sort_order")
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (fetchError) throw new Error(fetchError.message);
    lastSlide = data;
  }

  const nextSortOrder = lastSlide ? lastSlide.sort_order + 1 : 0;

  const extMatch = values.file.name.match(/\.(\w+)$/);
  const ext = extMatch ? extMatch[1] : "jpg";
  const path = `${FOLDER}/${Date.now()}_${Math.floor(Math.random() * 1e6)}.${ext}`;

  await uploadToBucket(BUCKET, path, values.file, values.file.type || "image/jpeg");

  if (API_ENABLED) {
    try {
      return (
        await api.post<{ data: HeroSlide }>("/website/hero-slides", {
          alt_ar: values.alt_ar,
          alt_en: values.alt_en,
          storage_path: path,
          sort_order: nextSortOrder,
        })
      ).data;
    } catch (err) {
      await removeFromBucket(BUCKET, [path]).catch(() => undefined);
      throw err;
    }
  }

  const { data, error } = await supabase
    .schema("website")
    .from("hero_slides")
    .insert({
      alt_ar: values.alt_ar,
      alt_en: values.alt_en,
      storage_path: path,
      sort_order: nextSortOrder,
    })
    .select("*")
    .single();

  if (error) {
    await removeFromBucket(BUCKET, [path]).catch(() => undefined);
    throw new Error(error.message);
  }

  return data;
};

const updateHeroSlideAlt = async ({
  id,
  values,
}: {
  id: string;
  values: HeroSlideAltFormValues;
}): Promise<void> => {
  if (API_ENABLED) {
    await api.patch(`/website/hero-slides/${id}`, values);
    return;
  }
  const { error } = await supabase
    .schema("website")
    .from("hero_slides")
    .update(values)
    .eq("id", id);

  if (error) throw new Error(error.message);
};

const deleteHeroSlide = async (slide: HeroSlide): Promise<void> => {
  await removeFromBucket(BUCKET, [slide.storage_path]);

  if (API_ENABLED) {
    await api.delete(`/website/hero-slides/${slide.id}`);
    return;
  }
  const { error } = await supabase
    .schema("website")
    .from("hero_slides")
    .delete()
    .eq("id", slide.id);

  if (error) throw new Error(error.message);
};

/** Recomputes sort_order to match each slide's position in the array. */
export const withSortOrder = (slides: HeroSlide[]): HeroSlide[] =>
  slides.map((slide, index) => ({ ...slide, sort_order: index }));

const reorderHeroSlides = async (slides: HeroSlide[]): Promise<void> => {
  if (API_ENABLED) {
    // Only sort_order changes; the other upserted columns are unchanged.
    await api.put("/website/hero-slides/order", {
      rows: slides.map((slide) => ({ id: slide.id, sort_order: slide.sort_order })),
    });
    return;
  }
  const { error } = await supabase
    .schema("website")
    .from("hero_slides")
    .upsert(
      slides.map((slide) => ({
        id: slide.id,
        alt_ar: slide.alt_ar,
        alt_en: slide.alt_en,
        storage_path: slide.storage_path,
        is_active: slide.is_active,
        sort_order: slide.sort_order,
      })),
      { onConflict: "id" },
    );

  if (error) throw new Error(error.message);
};

// Exported for the background prefetcher (src/lib/prefetch).
export const heroSlidesQueryOptions = () =>
  queryOptions({ queryKey: HERO_SLIDES_QUERY_KEY, queryFn: fetchHeroSlides });

export const useHeroSlidesQuery = () => useQuery(heroSlidesQueryOptions());

export const useCreateHeroSlide = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: createHeroSlide,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: HERO_SLIDES_QUERY_KEY });
    },
  });
};

export const useUpdateHeroSlideAlt = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: updateHeroSlideAlt,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: HERO_SLIDES_QUERY_KEY });
    },
  });
};

export const useDeleteHeroSlide = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: deleteHeroSlide,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: HERO_SLIDES_QUERY_KEY });
    },
  });
};

export const useReorderHeroSlides = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: reorderHeroSlides,
    onMutate: async (nextSlides) => {
      await queryClient.cancelQueries({ queryKey: HERO_SLIDES_QUERY_KEY });
      const previous = queryClient.getQueryData<HeroSlide[]>(
        HERO_SLIDES_QUERY_KEY,
      );
      queryClient.setQueryData(HERO_SLIDES_QUERY_KEY, nextSlides);
      return { previous };
    },
    onError: (_err, _next, context) => {
      if (context?.previous) {
        queryClient.setQueryData(HERO_SLIDES_QUERY_KEY, context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: HERO_SLIDES_QUERY_KEY });
    },
  });
};
