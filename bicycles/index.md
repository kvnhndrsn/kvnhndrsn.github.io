---
layout: default
title: Bicycles
---

<style>
.bikes {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 1rem;
    max-width: 900px;
    margin: 2rem auto;
}

.bikes img {
    display: block;
    width: 100%;
    aspect-ratio: 4/3;
    object-fit: cover;
    border-radius: 10px;
}

@media (max-width: 640px) {
    .bikes {
        grid-template-columns: 1fr;
    }
}
</style>

# Bicycles

<div class="bikes">
    <img src="/bicycles/Trek-FX2.webp" alt="Trek FX 2" loading="lazy">
    <img src="/bicycles/celervita.webp" alt="Celervita" loading="lazy">
</div>
