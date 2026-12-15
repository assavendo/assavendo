"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { publicImageUrl } from "@/lib/images";
import type { ProductImage } from "@/lib/types";

export function ProductGallery({ images, title, supplier = false }: {
  images: ProductImage[];
  title: string;
  supplier?: boolean;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const current = images[activeIndex];

  useEffect(() => {
    if (!previewOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); setPreviewOpen(false); }
      if (event.key === "ArrowLeft") { event.preventDefault(); setActiveIndex((index) => (index - 1 + images.length) % images.length); }
      if (event.key === "ArrowRight") { event.preventDefault(); setActiveIndex((index) => (index + 1) % images.length); }
      if (event.key === "Tab") {
        const controls = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])];
        if (!controls.length) return;
        const first = controls[0]; const last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      if (openerRef.current?.isConnected) openerRef.current.focus();
    };
  }, [images.length, previewOpen]);

  if (!images.length) {
    return <div className="gallery"><div className="main"><div className="cover-fallback" aria-hidden="true">{title}</div></div></div>;
  }

  const imageSrc = (image: ProductImage) => publicImageUrl(image.url, supplier);
  const imageAlt = (image: ProductImage) => image.alt || title;
  const showPrevious = () => setActiveIndex((index) => (index - 1 + images.length) % images.length);
  const showNext = () => setActiveIndex((index) => (index + 1) % images.length);

  return (
    <div className="gallery">
      <div className="main">
        <button className="gallery-open" type="button" onClick={(event) => { openerRef.current = event.currentTarget; setPreviewOpen(true); }} aria-label={`Agrandir l’image ${activeIndex + 1} : ${imageAlt(current)}`}>
          <Image key={current.url} src={imageSrc(current)} alt={imageAlt(current)} fill sizes="(max-width: 900px) 100vw, 560px" priority={activeIndex === 0} unoptimized />
          <span className="gallery-zoom-hint" aria-hidden="true">Agrandir ⤢</span>
        </button>
      </div>
      {images.length > 1 ? (
        <div className="thumbs" role="group" aria-label="Aperçus des images du produit">
          {images.map((image, index) => (
            <button
              className="gallery-thumb"
              key={image.url}
              type="button"
              onClick={() => setActiveIndex(index)}
              aria-label={`Afficher l’image ${index + 1} : ${imageAlt(image)}`}
              aria-pressed={activeIndex === index}
            >
              <Image src={imageSrc(image)} alt="" width={88} height={56} unoptimized />
            </button>
          ))}
        </div>
      ) : null}

      {previewOpen ? (
        <div className="gallery-lightbox" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setPreviewOpen(false); }}>
          <section ref={dialogRef} className="gallery-lightbox-panel" role="dialog" aria-modal="true" aria-label={`Aperçu du produit : ${title}`}>
            <button ref={closeRef} className="gallery-lightbox-close" type="button" onClick={() => setPreviewOpen(false)} aria-label="Fermer l’aperçu">×</button>
            {images.length > 1 ? <button className="gallery-lightbox-nav gallery-lightbox-prev" type="button" onClick={showPrevious} aria-label="Image précédente">‹</button> : null}
            <div className="gallery-lightbox-image">
              <Image key={current.url} src={imageSrc(current)} alt={imageAlt(current)} fill sizes="100vw" priority unoptimized />
            </div>
            {images.length > 1 ? <button className="gallery-lightbox-nav gallery-lightbox-next" type="button" onClick={showNext} aria-label="Image suivante">›</button> : null}
            <p className="gallery-lightbox-caption">{imageAlt(current)} <span>{activeIndex + 1} / {images.length}</span></p>
          </section>
        </div>
      ) : null}
    </div>
  );
}
