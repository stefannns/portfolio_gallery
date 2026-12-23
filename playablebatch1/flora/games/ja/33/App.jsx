import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
const FILES = {
  "bubble": "./assets/bubble.webp",
  "clasp": "./assets/clasp.webp",
  "cord-tag": "./assets/cord-tag.webp",
  "cord": "./assets/cord.webp",
  "cottage": "./assets/cottage.webp",
  "dot": "./assets/dot.webp",
  "eyelet": "./assets/eyelet.webp",
  "house": "./assets/fc4184aaca-house.webp",
  "jump-link": "./assets/jump-link.webp",
  "number-1": "./assets/number-1.webp",
  "number-10": "./assets/number-10.webp",
  "number-11": "./assets/number-11.webp",
  "number-12": "./assets/number-12.webp",
  "number-2": "./assets/number-2.webp",
  "number-3": "./assets/number-3.webp",
  "number-4": "./assets/number-4.webp",
  "number-5": "./assets/number-5.webp",
  "number-6": "./assets/number-6.webp",
  "number-7": "./assets/number-7.webp",
  "number-8": "./assets/number-8.webp",
  "number-9": "./assets/number-9.webp",
  "sky": "./assets/fecbee9202-sky.webp",
  "snow": "./assets/snow.webp",
  "star-ring": "./assets/star-ring.webp",
  "tag": "./assets/tag.webp",
  "tear": "./assets/tear.wav",
  "music": "./assets/fireplace-steady-84.mp3",
  "title": "./assets/title-paper-roof.webp",
  "balloon-1": "./assets/290d1f4c78-window-1.webp",
  "balloon-2": "./assets/321935678e-window-2.webp",
  "balloon-3": "./assets/aef40d9abe-window-3.webp",
  "balloon-4": "./assets/982f57e1bf-window-4.webp",
  "balloon-5": "./assets/49e396372d-window-5.webp",
  "balloon-6": "./assets/e32d72a98c-window-6.webp",
  "balloon-7": "./assets/35fcea8c46-window-7.webp",
  "balloon-8": "./assets/1c8000af5a-window-8.webp",
  "balloon-9": "./assets/ce54bba075-window-9.webp",
  "balloon-10": "./assets/f433eb3099-window-10.webp",
  "balloon-11": "./assets/be08fefaf7-window-11.webp",
  "balloon-12": "./assets/347e855058-window-12.webp",
  "charm-ring": "./assets/charm-ring.webp",
  "ornament-1": "./assets/e01068aca7-ornament-1.webp",
  "snow-1": "./assets/c5dedb3ece-snow-1.webp",
  "powder-1": "./assets/039fbb76f1-powder-1.webp",
  "ornament-2": "./assets/4928c27e69-ornament-2.webp",
  "snow-2": "./assets/786300db58-snow-2.webp",
  "powder-2": "./assets/473f3c47d6-powder-2.webp",
  "ornament-3": "./assets/d760afd43a-ornament-3.webp",
  "snow-3": "./assets/7d22247eeb-snow-3.webp",
  "powder-3": "./assets/b75cffc206-powder-3.webp",
  "ornament-4": "./assets/f471dfa375-ornament-4.webp",
  "snow-4": "./assets/a5d6108375-snow-4.webp",
  "powder-4": "./assets/2704ec797d-powder-4.webp",
  "ornament-5": "./assets/4ada3dbaff-ornament-5.webp",
  "snow-5": "./assets/e7dfdf7c54-snow-5.webp",
  "powder-5": "./assets/838f685d5f-powder-5.webp",
  "ornament-6": "./assets/ad8624516a-ornament-6.webp",
  "snow-6": "./assets/97c7d950b3-snow-6.webp",
  "powder-6": "./assets/590d90857b-powder-6.webp",
  "ornament-7": "./assets/58c89e8e32-ornament-7.webp",
  "snow-7": "./assets/2c3b3d7e15-snow-7.webp",
  "powder-7": "./assets/4a65383230-powder-7.webp",
  "ornament-8": "./assets/1e96dbdaf0-ornament-8.webp",
  "snow-8": "./assets/d96999afd5-snow-8.webp",
  "powder-8": "./assets/e3192661b6-powder-8.webp",
  "ornament-9": "./assets/be5dc0570e-ornament-9.webp",
  "snow-9": "./assets/5f96be1ed9-snow-9.webp",
  "powder-9": "./assets/f9075155ce-powder-9.webp",
  "ornament-10": "./assets/91ce4ea095-ornament-10.webp",
  "snow-10": "./assets/0abe07c40b-snow-10.webp",
  "powder-10": "./assets/89893d9b0e-powder-10.webp",
  "ornament-11": "./assets/c19552ac1e-ornament-11.webp",
  "snow-11": "./assets/d21938f693-snow-11.webp",
  "powder-11": "./assets/99639bea3a-powder-11.webp",
  "ornament-12": "./assets/310ff5eafc-ornament-12.webp",
  "snow-12": "./assets/9d0cf5b8d4-snow-12.webp",
  "powder-12": "./assets/0f1cfc533d-powder-12.webp",
  "window-paper": "./assets/window-paper-cream.webp",
  "sock-frost": "./assets/sock-frost.webp",
  "sock-robin": "./assets/sock-robin.webp",
  "sock-fir": "./assets/sock-fir.webp",
  "sock-snowman": "./assets/sock-snowman.webp",
  "sock-skate": "./assets/sock-skate.webp",
  "sock-sledge": "./assets/sock-sledge.webp",
  "sock-dachshund": "./assets/sock-dachshund.webp",
  "sock-cocoa": "./assets/sock-cocoa.webp",
  "sock-gingerbread": "./assets/sock-gingerbread.webp",
  "sock-lights": "./assets/sock-lights.webp",
  "sock-mail": "./assets/sock-mail.webp",
  "sock-star": "./assets/sock-star.webp"
};
const SHAPES = {
  "balloon-1": "polygon(96.25% 50.00%,95.14% 52.22%,96.56% 54.59%,97.65% 57.07%,98.18% 59.58%,98.27% 62.09%,97.92% 64.54%,96.75% 66.73%,95.58% 68.88%,97.29% 72.37%,98.10% 75.71%,98.15% 78.86%,97.56% 81.78%,96.03% 84.14%,95.77% 87.57%,95.45% 91.19%,93.67% 93.67%,91.19% 95.45%,87.03% 95.12%,82.62% 93.98%,80.48% 95.61%,77.88% 96.51%,74.41% 95.67%,70.41% 93.16%,68.60% 94.89%,66.48% 96.05%,64.20% 96.80%,61.65% 96.52%,58.86% 94.53%,56.44% 93.44%,54.46% 95.29%,52.29% 96.52%,50.00% 96.89%,47.74% 96.09%,45.61% 94.55%,43.56% 93.44%,40.83% 96.10%,38.27% 96.83%,35.89% 96.50%,33.81% 95.25%,31.89% 93.72%,28.04% 96.42%,24.99% 96.79%,22.45% 95.96%,20.35% 94.38%,15.36% 96.71%,11.49% 96.92%,9.09% 95.14%,7.45% 92.55%,6.28% 89.62%,5.13% 86.82%,3.63% 84.39%,3.06% 81.36%,3.04% 78.15%,3.59% 74.81%,4.92% 71.32%,4.42% 68.88%,3.55% 66.62%,2.69% 64.35%,2.35% 61.94%,2.65% 59.42%,3.19% 56.94%,4.28% 54.50%,5.18% 52.20%,4.06% 50.00%,3.16% 47.70%,2.59% 45.33%,2.35% 42.93%,2.65% 40.58%,3.48% 38.35%,4.31% 36.14%,4.35% 33.67%,2.65% 30.39%,1.85% 27.23%,1.90% 24.29%,2.49% 21.52%,3.59% 18.99%,5.34% 16.88%,5.13% 13.18%,5.42% 9.59%,6.85% 6.85%,8.81% 4.55%,11.36% 2.91%,15.11% 2.95%,20.58% 5.98%,22.67% 4.40%,24.99% 3.21%,27.86% 3.19%,31.40% 5.11%,33.92% 5.05%,35.89% 3.50%,38.17% 2.76%,40.60% 2.76%,43.17% 3.93%,45.61% 5.45%,47.74% 3.91%,50.00% 3.11%,52.32% 2.74%,54.62% 3.12%,56.72% 4.67%,58.80% 5.78%,61.73% 3.17%,64.32% 2.79%,66.76% 3.15%,68.96% 4.22%,71.05% 5.50%,75.21% 2.84%,78.26% 2.85%,80.71% 4.03%,82.93% 5.59%,88.91% 2.58%,92.26% 3.37%,94.28% 5.72%,95.45% 8.81%,95.77% 12.43%,95.51% 16.24%,96.41% 18.99%,97.78% 21.36%,98.38% 24.14%,98.44% 27.09%,97.94% 30.14%,96.75% 33.27%,94.77% 36.42%,96.21% 38.43%,97.14% 40.62%,97.65% 42.93%,97.72% 45.30%,97.15% 47.68%)",
  "balloon-2": "polygon(97.14% 50.00%,97.08% 52.31%,97.14% 54.64%,97.08% 56.98%,97.12% 59.37%,97.05% 61.78%,97.06% 64.28%,97.06% 66.84%,97.01% 69.47%,97.03% 72.24%,96.98% 75.11%,96.96% 78.15%,96.94% 81.36%,96.90% 84.78%,96.89% 88.48%,96.88% 92.49%,96.83% 96.83%,93.33% 97.81%,89.27% 97.86%,85.53% 97.90%,82.00% 97.89%,78.73% 97.94%,75.65% 97.98%,72.68% 97.95%,69.86% 97.96%,67.18% 98.02%,64.57% 98.04%,62.03% 98.04%,59.55% 98.01%,57.13% 98.09%,54.73% 98.04%,52.36% 98.10%,50.00% 98.05%,47.64% 98.10%,45.27% 98.04%,42.87% 98.09%,40.45% 98.01%,37.97% 98.04%,35.43% 98.04%,32.82% 98.02%,30.14% 97.96%,27.32% 97.95%,24.35% 97.98%,21.27% 97.94%,18.00% 97.89%,14.47% 97.90%,10.73% 97.86%,6.97% 97.47%,3.57% 96.43%,3.54% 92.11%,3.46% 88.19%,3.47% 84.51%,3.44% 81.11%,3.43% 77.91%,3.42% 74.90%,2.97% 72.24%,2.99% 69.47%,2.94% 66.84%,3.04% 64.24%,3.28% 61.70%,3.32% 59.28%,3.26% 56.93%,2.86% 54.64%,2.92% 52.31%,2.86% 50.00%,2.92% 47.69%,2.86% 45.36%,2.92% 43.02%,3.21% 40.69%,3.28% 38.30%,3.37% 35.86%,3.80% 33.47%,4.56% 31.18%,5.44% 28.92%,6.53% 26.76%,7.43% 24.48%,8.73% 22.42%,9.95% 20.30%,11.54% 18.44%,13.39% 16.82%,15.22% 15.22%,16.90% 13.47%,18.94% 12.16%,21.04% 10.95%,22.87% 9.39%,25.12% 8.50%,27.30% 7.53%,29.31% 6.26%,31.61% 5.61%,33.81% 4.76%,36.09% 4.13%,38.44% 3.84%,40.69% 3.21%,43.00% 2.81%,45.32% 2.53%,47.65% 2.24%,50.00% 1.95%,52.36% 1.90%,54.70% 2.30%,57.08% 2.25%,59.44% 2.54%,61.73% 3.17%,64.11% 3.48%,66.53% 3.80%,68.73% 4.77%,71.17% 5.23%,73.34% 6.32%,75.64% 7.23%,77.77% 8.45%,80.11% 9.40%,81.99% 11.02%,83.94% 12.55%,85.98% 14.02%,87.96% 15.60%,89.25% 17.79%,91.24% 19.42%,92.50% 21.60%,93.74% 23.78%,94.58% 26.17%,95.38% 28.53%,96.28% 30.83%,96.63% 33.32%,97.06% 35.72%,97.05% 38.22%,97.12% 40.63%,97.08% 43.02%,97.25% 45.35%,97.08% 47.69%)",
  "balloon-3": "polygon(98.19% 50.00%,98.24% 52.37%,98.28% 54.76%,97.99% 57.12%,97.06% 59.36%,96.54% 61.66%,95.92% 63.93%,95.38% 66.24%,95.61% 68.89%,96.46% 71.97%,97.30% 75.28%,98.10% 78.83%,98.04% 82.10%,97.52% 85.25%,96.56% 88.21%,94.95% 90.74%,93.12% 93.12%,90.81% 95.02%,88.01% 96.31%,84.93% 97.10%,80.68% 95.92%,75.93% 93.26%,71.46% 90.15%,68.47% 89.04%,66.16% 89.01%,64.26% 89.86%,62.57% 91.43%,60.67% 92.62%,58.78% 94.13%,56.77% 95.67%,54.62% 96.90%,52.32% 97.29%,50.00% 97.66%,47.68% 97.29%,45.42% 96.48%,43.27% 95.35%,41.30% 93.72%,39.51% 91.89%,37.68% 90.61%,35.88% 89.46%,33.84% 89.01%,31.53% 89.04%,28.13% 90.91%,23.36% 94.44%,18.79% 96.72%,15.07% 97.10%,11.99% 96.31%,9.12% 95.10%,6.88% 93.12%,5.05% 90.74%,3.44% 88.21%,2.48% 85.25%,1.96% 82.10%,1.90% 78.83%,2.42% 75.43%,3.25% 72.11%,4.39% 68.89%,4.62% 66.24%,4.39% 63.84%,4.08% 61.50%,3.25% 59.30%,2.64% 57.02%,2.04% 54.72%,1.76% 52.37%,1.81% 50.00%,2.08% 47.65%,2.36% 45.31%,2.64% 42.98%,3.46% 40.74%,4.08% 38.50%,4.39% 36.16%,4.42% 33.69%,3.51% 30.74%,2.97% 27.75%,2.14% 24.42%,1.90% 21.17%,2.22% 18.08%,2.48% 14.75%,3.44% 11.79%,5.05% 9.26%,6.88% 6.88%,9.12% 4.90%,11.79% 3.44%,15.07% 2.90%,19.32% 4.08%,24.29% 7.11%,28.74% 10.22%,31.90% 11.73%,34.13% 11.67%,35.88% 10.54%,37.68% 9.39%,39.51% 8.11%,41.26% 6.08%,43.27% 4.65%,45.38% 3.10%,47.68% 2.71%,50.00% 2.34%,52.32% 2.71%,54.65% 2.78%,56.84% 3.91%,58.86% 5.45%,60.75% 7.07%,62.57% 8.57%,64.41% 9.74%,66.32% 10.59%,68.65% 10.57%,71.66% 9.47%,75.93% 6.74%,81.21% 3.28%,84.93% 2.90%,88.28% 3.36%,90.88% 4.90%,93.12% 6.88%,94.95% 9.26%,96.31% 11.99%,97.52% 14.75%,98.04% 17.90%,98.10% 21.17%,97.86% 24.42%,97.03% 27.75%,95.90% 30.99%,95.38% 33.76%,95.10% 36.32%,95.41% 38.63%,96.22% 40.81%,96.83% 43.05%,97.43% 45.33%,97.92% 47.65%)",
  "balloon-4": "polygon(97.30% 50.00%,97.25% 52.32%,97.19% 54.65%,97.27% 57.01%,96.87% 59.32%,97.17% 61.82%,97.23% 64.33%,97.15% 66.87%,96.82% 69.39%,97.12% 72.29%,97.14% 75.20%,97.09% 78.22%,97.05% 81.44%,96.71% 84.64%,94.12% 86.20%,91.12% 87.27%,88.56% 88.56%,86.46% 90.23%,84.90% 92.53%,83.28% 94.87%,81.91% 97.75%,78.78% 98.02%,75.71% 98.10%,72.75% 98.10%,69.95% 98.16%,67.24% 98.17%,64.61% 98.15%,62.08% 98.22%,59.58% 98.17%,57.15% 98.22%,54.74% 98.15%,52.37% 98.21%,50.00% 97.91%,47.63% 98.21%,45.26% 98.15%,42.85% 98.22%,40.49% 97.81%,38.01% 97.87%,35.50% 97.80%,32.76% 98.17%,30.19% 97.82%,27.25% 98.10%,24.29% 98.10%,21.22% 98.02%,18.09% 97.75%,16.72% 94.87%,15.48% 92.06%,13.54% 90.23%,11.44% 88.56%,9.23% 86.95%,6.26% 85.90%,2.90% 84.93%,2.55% 81.71%,2.50% 78.47%,2.43% 75.42%,2.44% 72.49%,2.85% 69.53%,2.85% 66.87%,2.77% 64.33%,2.83% 61.82%,2.78% 59.39%,2.73% 57.01%,2.33% 54.70%,2.75% 52.32%,2.70% 50.00%,2.75% 47.68%,2.81% 45.35%,2.73% 42.99%,2.78% 40.61%,2.83% 38.18%,2.77% 35.67%,2.85% 33.13%,2.85% 30.47%,2.88% 27.71%,2.86% 24.80%,2.91% 21.78%,2.95% 18.56%,3.39% 15.43%,7.00% 14.71%,9.95% 13.70%,12.12% 12.12%,14.27% 10.57%,16.24% 8.87%,17.44% 6.10%,18.96% 3.55%,21.59% 2.60%,24.46% 2.22%,27.40% 2.23%,30.19% 2.18%,32.89% 2.17%,35.50% 2.20%,38.01% 2.13%,40.49% 2.19%,42.90% 2.14%,45.28% 2.09%,47.66% 2.39%,50.00% 2.46%,52.35% 2.15%,54.72% 2.09%,57.10% 2.14%,59.51% 2.19%,61.99% 2.13%,64.50% 2.20%,67.11% 2.17%,69.81% 2.18%,72.60% 2.23%,75.37% 2.54%,78.60% 2.29%,81.64% 2.65%,82.92% 5.61%,84.37% 8.12%,86.14% 10.13%,88.05% 11.95%,90.77% 13.05%,93.56% 14.25%,97.10% 15.07%,97.85% 18.03%,97.50% 21.53%,97.57% 24.58%,97.56% 27.51%,97.60% 30.28%,97.60% 32.97%,97.23% 35.67%,97.17% 38.18%,97.22% 40.61%,97.27% 42.99%,97.19% 45.35%,97.25% 47.68%)",
  "balloon-5": "polygon(97.34% 50.00%,95.99% 52.26%,95.47% 54.48%,96.37% 56.88%,96.67% 59.28%,96.96% 61.76%,97.00% 64.26%,96.35% 66.59%,95.70% 68.93%,95.04% 71.30%,94.98% 74.04%,95.87% 77.49%,96.23% 80.89%,95.89% 84.03%,94.89% 86.84%,93.56% 89.48%,91.48% 91.48%,89.08% 93.12%,86.02% 93.89%,82.56% 93.90%,79.38% 93.97%,77.01% 95.06%,74.60% 96.02%,72.06% 96.64%,69.34% 96.68%,66.47% 96.02%,63.67% 95.08%,61.30% 95.12%,59.17% 96.09%,56.93% 96.72%,54.64% 97.12%,52.31% 97.05%,50.00% 96.75%,47.73% 96.11%,45.52% 95.47%,43.26% 95.43%,40.69% 96.78%,38.12% 97.41%,35.50% 97.79%,32.98% 97.57%,30.53% 97.01%,28.25% 96.00%,25.79% 95.29%,21.84% 96.98%,18.65% 96.92%,15.47% 96.55%,12.63% 95.53%,10.29% 93.82%,8.60% 91.40%,7.32% 88.68%,6.38% 85.80%,4.49% 83.75%,3.48% 81.09%,3.12% 78.10%,3.77% 74.71%,5.28% 71.15%,4.63% 68.79%,3.65% 66.59%,3.00% 64.26%,2.70% 61.85%,2.99% 59.35%,3.63% 56.88%,4.53% 54.48%,4.24% 52.25%,3.01% 50.00%,2.36% 47.66%,2.41% 45.31%,2.35% 42.93%,2.76% 40.60%,3.96% 38.47%,4.02% 36.05%,2.09% 32.86%,1.79% 30.03%,1.87% 27.24%,2.53% 24.62%,3.73% 22.27%,5.05% 19.96%,5.06% 16.67%,5.38% 13.38%,6.36% 10.44%,8.02% 8.02%,10.52% 6.44%,13.16% 5.11%,16.46% 4.77%,19.77% 4.75%,23.24% 5.35%,25.57% 4.29%,27.74% 2.94%,30.39% 2.66%,33.06% 2.65%,35.71% 2.89%,38.61% 4.53%,40.97% 4.61%,43.02% 2.93%,45.29% 2.18%,47.64% 1.89%,50.00% 1.95%,52.36% 1.89%,54.71% 2.18%,57.03% 2.58%,59.24% 3.57%,61.62% 3.62%,64.39% 2.55%,67.06% 2.31%,69.88% 2.01%,72.56% 2.30%,75.10% 3.05%,77.55% 4.03%,80.95% 3.67%,84.81% 3.07%,88.19% 3.47%,90.66% 5.13%,92.82% 7.18%,94.25% 9.89%,94.89% 13.16%,94.28% 17.16%,94.27% 20.42%,94.96% 23.05%,95.60% 25.63%,95.68% 28.40%,95.70% 31.07%,95.02% 33.89%,95.42% 36.22%,96.38% 38.38%,97.24% 40.60%,97.88% 42.90%,97.94% 45.28%,97.99% 47.64%)",
  "balloon-6": "polygon(98.26% 50.00%,98.20% 52.37%,98.27% 54.75%,98.21% 57.15%,98.27% 59.60%,98.20% 62.07%,98.23% 64.63%,97.91% 67.14%,98.11% 69.93%,98.15% 72.77%,98.13% 75.72%,98.13% 78.85%,98.05% 82.10%,97.37% 85.13%,93.93% 86.05%,91.32% 87.45%,89.09% 89.09%,87.45% 91.32%,85.98% 93.84%,85.06% 97.27%,81.84% 97.65%,78.54% 97.62%,75.44% 97.60%,72.57% 97.72%,69.74% 97.67%,67.06% 97.68%,64.49% 97.78%,61.96% 97.74%,59.51% 97.80%,57.08% 97.74%,54.71% 97.79%,52.34% 97.73%,50.00% 97.79%,47.66% 97.73%,45.29% 97.79%,42.92% 97.74%,40.49% 97.80%,38.04% 97.74%,35.51% 97.78%,32.94% 97.68%,30.26% 97.67%,27.43% 97.72%,24.56% 97.60%,21.46% 97.62%,18.16% 97.65%,14.94% 97.27%,14.02% 93.84%,12.71% 91.14%,10.65% 89.35%,8.68% 87.45%,6.16% 85.98%,2.82% 84.99%,1.95% 82.10%,1.87% 78.85%,1.87% 75.72%,1.53% 72.93%,1.89% 69.93%,1.87% 67.22%,1.77% 64.63%,1.80% 62.07%,1.73% 59.60%,1.79% 57.15%,1.73% 54.75%,1.80% 52.37%,1.74% 50.00%,1.80% 47.63%,1.73% 45.25%,1.79% 42.85%,1.73% 40.40%,1.80% 37.93%,1.77% 35.37%,1.87% 32.78%,1.89% 30.07%,1.85% 27.23%,1.87% 24.28%,1.87% 21.15%,1.95% 17.90%,1.96% 14.37%,5.24% 13.27%,8.68% 12.55%,10.65% 10.65%,12.39% 8.51%,14.02% 6.16%,14.87% 2.63%,17.96% 2.05%,21.27% 2.07%,24.33% 1.98%,27.28% 1.96%,30.12% 2.00%,32.82% 1.98%,35.44% 1.99%,37.96% 1.91%,40.45% 1.96%,42.87% 1.91%,45.26% 1.85%,47.64% 1.92%,50.00% 1.86%,52.36% 1.92%,54.74% 1.85%,57.13% 1.91%,59.55% 1.96%,62.04% 1.91%,64.56% 1.99%,67.18% 1.98%,69.88% 2.00%,72.72% 1.96%,75.67% 1.98%,78.73% 2.07%,82.04% 2.05%,85.27% 2.44%,86.13% 5.98%,87.61% 8.51%,89.01% 10.99%,91.32% 12.55%,94.30% 13.64%,97.75% 14.58%,98.05% 17.90%,98.13% 21.15%,98.13% 24.28%,98.15% 27.23%,98.11% 30.07%,98.13% 32.78%,98.23% 35.37%,98.20% 37.93%,98.27% 40.40%,98.21% 42.85%,98.27% 45.25%,98.20% 47.63%)",
  "balloon-7": "polygon(98.20% 50.00%,98.25% 52.37%,98.18% 54.75%,98.21% 57.15%,98.22% 59.59%,98.22% 62.08%,98.19% 64.62%,98.12% 67.22%,98.11% 69.93%,98.15% 72.77%,96.88% 75.06%,93.56% 76.11%,91.42% 77.68%,90.10% 79.74%,89.09% 82.08%,88.19% 84.61%,87.59% 87.59%,87.22% 91.06%,86.46% 94.42%,83.40% 95.03%,80.43% 95.54%,76.99% 95.04%,74.09% 95.07%,71.30% 95.03%,68.69% 95.13%,66.13% 95.08%,63.68% 95.09%,61.32% 95.19%,58.98% 95.16%,56.69% 95.12%,54.45% 95.18%,52.24% 95.66%,50.00% 95.72%,47.76% 95.66%,45.50% 95.71%,43.23% 95.65%,40.91% 95.69%,38.58% 95.60%,36.17% 95.61%,33.69% 95.58%,31.10% 95.62%,28.19% 96.10%,25.40% 96.02%,22.40% 96.05%,19.27% 95.99%,15.90% 95.98%,13.07% 95.00%,12.93% 90.90%,12.41% 87.59%,11.25% 85.12%,10.08% 82.76%,8.60% 80.70%,5.62% 79.65%,2.28% 78.60%,1.89% 75.72%,1.85% 72.77%,1.89% 69.93%,1.88% 67.22%,1.81% 64.62%,1.78% 62.08%,1.78% 59.59%,1.79% 57.15%,1.82% 54.75%,1.75% 52.37%,1.80% 50.00%,1.75% 47.63%,2.03% 45.28%,2.11% 42.90%,2.09% 40.47%,1.78% 37.92%,1.81% 35.38%,1.88% 32.78%,2.19% 30.19%,1.85% 27.23%,1.89% 24.28%,2.28% 21.40%,6.34% 20.83%,8.60% 19.30%,9.83% 17.03%,11.01% 14.66%,12.19% 12.19%,12.78% 8.94%,13.07% 5.00%,15.90% 4.02%,19.27% 4.01%,22.40% 3.95%,25.40% 3.98%,28.19% 3.90%,30.90% 3.88%,33.51% 3.91%,36.01% 3.88%,38.45% 3.87%,40.83% 3.89%,43.15% 3.82%,45.46% 3.86%,47.73% 3.80%,50.00% 3.85%,52.27% 3.80%,54.54% 3.86%,56.85% 3.82%,59.17% 3.89%,61.55% 3.87%,63.99% 3.88%,66.49% 3.91%,69.10% 3.88%,71.81% 3.90%,74.60% 3.98%,77.60% 3.95%,80.73% 4.01%,84.10% 4.02%,86.32% 5.75%,86.64% 9.58%,87.36% 12.64%,88.75% 14.88%,89.92% 17.24%,92.09% 18.78%,95.90% 19.33%,97.81% 21.34%,98.11% 24.28%,98.15% 27.23%,98.11% 30.07%,98.12% 32.78%,98.19% 35.38%,98.22% 37.92%,98.22% 40.41%,98.21% 42.85%,98.18% 45.25%,98.25% 47.63%)",
  "balloon-8": "polygon(97.97% 50.00%,97.91% 52.35%,98.00% 54.73%,97.58% 57.06%,97.18% 59.38%,96.53% 61.66%,96.15% 64.00%,95.41% 66.25%,94.68% 68.51%,93.60% 70.62%,92.54% 72.74%,91.15% 74.66%,90.00% 76.72%,88.64% 78.65%,87.18% 80.52%,85.74% 82.39%,83.92% 83.92%,82.22% 85.55%,80.35% 86.98%,78.58% 88.53%,76.72% 90.00%,74.73% 91.26%,72.61% 92.31%,70.51% 93.37%,68.41% 94.44%,66.29% 95.53%,64.00% 96.15%,61.75% 96.91%,59.41% 97.31%,57.06% 97.58%,54.73% 98.00%,52.37% 98.30%,50.00% 98.36%,47.63% 98.30%,45.27% 98.00%,42.94% 97.58%,40.59% 97.31%,38.25% 96.91%,36.00% 96.15%,33.71% 95.53%,31.59% 94.44%,29.49% 93.37%,27.20% 92.65%,25.07% 91.59%,23.13% 90.21%,21.27% 88.74%,19.32% 87.38%,17.52% 85.83%,15.80% 84.20%,14.26% 82.39%,12.72% 80.60%,11.05% 78.89%,10.00% 76.72%,8.41% 74.93%,7.46% 72.74%,6.40% 70.62%,5.32% 68.51%,4.59% 66.25%,3.85% 64.00%,3.09% 61.75%,2.82% 59.38%,2.42% 57.06%,2.00% 54.73%,2.09% 52.35%,2.03% 50.00%,2.09% 47.65%,2.39% 45.31%,2.80% 43.00%,3.08% 40.67%,3.84% 38.44%,4.59% 36.23%,5.69% 34.14%,6.40% 31.94%,7.45% 29.88%,8.15% 27.63%,9.19% 25.54%,10.98% 23.92%,12.41% 22.12%,13.52% 20.06%,15.03% 18.31%,16.81% 16.81%,18.39% 15.13%,19.98% 13.42%,22.04% 12.30%,23.92% 10.98%,25.67% 9.41%,27.57% 8.04%,29.82% 7.34%,31.89% 6.28%,34.01% 5.32%,36.19% 4.47%,38.44% 3.84%,40.74% 3.46%,42.98% 2.68%,45.31% 2.39%,47.64% 1.96%,50.00% 2.03%,52.36% 1.96%,54.69% 2.39%,57.02% 2.68%,59.33% 3.08%,61.66% 3.47%,63.93% 4.09%,66.16% 4.83%,68.26% 5.92%,70.51% 6.63%,72.61% 7.69%,74.73% 8.74%,76.72% 10.00%,78.58% 11.47%,80.35% 13.02%,82.22% 14.45%,83.92% 16.08%,85.35% 17.96%,87.18% 19.48%,88.64% 21.35%,90.00% 23.28%,91.15% 25.34%,92.19% 27.45%,93.60% 29.38%,94.32% 31.64%,95.05% 33.88%,95.78% 36.11%,96.53% 38.34%,96.92% 40.67%,97.20% 43.00%,97.61% 45.31%,97.91% 47.65%)",
  "balloon-9": "polygon(96.10% 50.00%,97.19% 52.32%,97.75% 54.70%,97.98% 57.12%,97.98% 59.54%,97.96% 62.01%,97.71% 64.47%,96.84% 66.76%,95.96% 69.04%,95.16% 71.36%,95.16% 74.14%,95.98% 77.56%,95.96% 80.71%,95.73% 83.92%,95.06% 86.98%,93.89% 89.78%,91.88% 91.88%,89.71% 93.81%,86.32% 94.25%,81.25% 92.13%,78.45% 92.58%,76.65% 94.46%,74.43% 95.71%,71.85% 96.20%,68.60% 94.90%,64.94% 91.74%,63.08% 93.12%,61.25% 94.92%,59.12% 95.83%,56.86% 96.22%,54.47% 95.36%,52.17% 94.07%,50.00% 91.83%,47.83% 94.07%,45.53% 95.36%,43.14% 96.22%,40.88% 95.83%,38.85% 94.52%,36.92% 93.12%,34.89% 92.23%,31.04% 95.77%,28.15% 96.20%,25.57% 95.71%,23.35% 94.46%,21.61% 92.49%,18.44% 92.55%,13.28% 94.74%,9.87% 94.27%,7.53% 92.47%,5.65% 90.20%,4.46% 87.38%,3.85% 84.23%,3.52% 81.05%,3.49% 77.88%,4.01% 74.58%,4.84% 71.36%,4.04% 69.04%,3.16% 66.76%,2.29% 64.47%,2.04% 62.01%,2.02% 59.54%,2.02% 57.12%,2.25% 54.70%,3.12% 52.30%,4.21% 50.00%,4.16% 47.75%,3.39% 45.41%,2.85% 43.01%,2.53% 40.56%,2.25% 38.04%,2.59% 35.62%,3.16% 33.24%,4.04% 30.96%,4.84% 28.64%,4.29% 25.57%,3.75% 22.28%,3.78% 19.12%,4.10% 15.96%,4.70% 12.82%,6.11% 10.22%,7.97% 7.97%,10.36% 6.27%,14.41% 6.63%,20.12% 9.71%,21.84% 7.85%,23.62% 5.99%,25.81% 4.75%,28.77% 5.12%,32.32% 7.31%,35.20% 8.65%,36.92% 6.88%,38.85% 5.48%,41.07% 5.09%,43.33% 5.01%,45.71% 6.40%,47.99% 9.05%,50.00% 8.17%,52.17% 5.93%,54.43% 5.05%,56.67% 5.01%,58.75% 6.01%,60.59% 7.70%,62.42% 9.07%,65.92% 5.51%,68.76% 4.71%,71.40% 4.74%,73.50% 6.03%,75.26% 7.86%,80.24% 4.74%,84.17% 3.93%,87.44% 4.38%,89.92% 5.96%,91.59% 8.41%,92.73% 11.27%,93.37% 14.41%,93.64% 17.63%,93.44% 20.97%,92.85% 24.32%,94.33% 26.30%,96.01% 28.24%,96.83% 30.60%,97.14% 33.13%,97.71% 35.53%,97.75% 38.04%,97.47% 40.56%,96.94% 43.04%,96.30% 45.44%,95.53% 47.76%)",
  "balloon-10": "polygon(98.46% 50.00%,98.51% 52.38%,98.55% 54.78%,98.47% 57.19%,98.48% 59.64%,98.47% 62.14%,98.43% 64.69%,98.46% 67.34%,98.44% 70.06%,98.46% 72.92%,98.41% 75.88%,98.37% 78.99%,98.05% 82.10%,98.31% 85.83%,98.31% 89.65%,97.98% 93.48%,96.24% 96.24%,92.19% 96.55%,88.22% 96.57%,84.55% 96.59%,81.15% 96.62%,78.00% 96.72%,74.97% 96.71%,72.10% 96.72%,69.37% 96.75%,66.72% 96.74%,64.19% 96.79%,61.72% 96.80%,59.31% 96.80%,56.94% 96.77%,54.61% 96.84%,52.30% 96.80%,50.00% 96.86%,47.70% 96.80%,45.39% 96.84%,43.06% 96.77%,40.69% 96.80%,38.28% 96.80%,35.81% 96.79%,33.28% 96.74%,30.63% 96.75%,27.90% 96.72%,25.03% 96.71%,22.00% 96.72%,18.85% 96.62%,15.45% 96.59%,11.78% 96.57%,7.81% 96.55%,3.76% 96.24%,2.34% 93.20%,2.02% 89.38%,2.21% 85.44%,2.22% 81.93%,1.91% 78.83%,2.16% 75.57%,1.83% 72.78%,1.86% 69.94%,1.85% 67.23%,1.78% 64.63%,1.84% 62.06%,1.84% 59.58%,1.74% 57.16%,1.77% 54.75%,1.81% 52.37%,1.75% 50.00%,1.81% 47.63%,1.77% 45.25%,1.74% 42.84%,1.84% 40.42%,1.84% 37.94%,1.78% 35.37%,1.85% 32.77%,1.86% 30.06%,1.83% 27.22%,1.87% 24.28%,1.91% 21.17%,1.95% 17.90%,1.95% 14.36%,2.02% 10.62%,2.02% 6.52%,3.46% 3.46%,7.45% 3.06%,11.44% 3.01%,15.13% 2.98%,18.55% 2.93%,21.78% 2.92%,24.83% 2.91%,27.72% 2.90%,30.47% 2.85%,33.13% 2.86%,35.68% 2.80%,38.17% 2.78%,40.61% 2.78%,43.00% 2.80%,45.35% 2.84%,47.68% 2.77%,50.00% 2.82%,52.32% 2.77%,54.65% 2.84%,57.00% 2.80%,59.39% 2.78%,61.83% 2.78%,64.32% 2.80%,66.87% 2.86%,69.53% 2.85%,72.28% 2.90%,75.17% 2.91%,78.22% 2.92%,81.45% 2.93%,84.87% 2.98%,88.56% 3.01%,92.55% 3.06%,96.54% 3.46%,98.29% 6.23%,98.31% 10.35%,98.31% 14.17%,98.31% 17.72%,98.37% 21.01%,98.41% 24.12%,98.46% 27.08%,98.44% 29.94%,98.46% 32.66%,98.43% 35.31%,98.47% 37.86%,98.48% 40.36%,98.47% 42.81%,98.55% 45.22%,98.51% 47.62%)",
  "balloon-11": "polygon(97.93% 50.00%,97.52% 52.33%,97.59% 54.69%,97.53% 57.05%,97.48% 59.44%,97.53% 61.90%,97.45% 64.39%,97.46% 66.98%,97.44% 69.65%,97.49% 72.46%,97.47% 75.38%,97.39% 78.40%,97.41% 81.68%,97.31% 85.09%,97.35% 88.86%,97.31% 92.88%,97.24% 97.24%,93.52% 98.01%,89.46% 98.08%,85.65% 98.07%,82.13% 98.09%,78.83% 98.09%,75.71% 98.10%,72.76% 98.13%,69.97% 98.21%,67.38% 98.57%,64.74% 98.58%,62.08% 98.21%,59.60% 98.29%,57.15% 98.23%,54.76% 98.29%,52.37% 98.23%,50.00% 98.29%,47.63% 98.23%,45.24% 98.29%,42.85% 98.23%,40.40% 98.29%,37.92% 98.21%,35.26% 98.58%,32.70% 98.35%,30.03% 98.21%,27.24% 98.13%,24.29% 98.10%,20.99% 98.40%,17.67% 98.39%,14.14% 98.35%,10.31% 98.36%,6.17% 98.36%,3.10% 96.90%,3.12% 92.49%,3.10% 88.49%,3.07% 84.81%,2.99% 81.41%,3.02% 78.16%,2.94% 75.15%,2.94% 72.26%,2.88% 69.52%,2.87% 66.86%,2.89% 64.29%,2.93% 61.79%,2.87% 59.37%,2.82% 57.00%,2.41% 54.69%,2.48% 52.33%,2.42% 50.00%,2.48% 47.67%,2.41% 45.31%,2.47% 42.95%,2.52% 40.56%,2.93% 38.21%,2.89% 35.71%,3.31% 33.30%,4.08% 30.98%,4.96% 28.70%,6.06% 26.51%,7.07% 24.27%,8.58% 22.32%,9.89% 20.25%,11.49% 18.39%,13.09% 16.54%,14.77% 14.77%,16.78% 13.35%,18.39% 11.49%,20.46% 10.17%,22.71% 9.16%,24.75% 7.87%,26.96% 6.89%,29.15% 5.92%,31.34% 4.95%,33.65% 4.31%,35.95% 3.68%,38.32% 3.39%,40.60% 2.76%,42.93% 2.35%,45.28% 2.06%,47.64% 2.01%,50.00% 1.71%,52.37% 1.77%,54.76% 1.71%,57.10% 2.12%,59.47% 2.41%,61.85% 2.70%,64.26% 3.00%,66.59% 3.65%,68.98% 4.19%,71.30% 4.96%,73.71% 5.65%,75.79% 6.96%,77.94% 8.18%,80.24% 9.23%,82.43% 10.49%,84.41% 12.04%,86.31% 13.69%,88.31% 15.28%,89.70% 17.42%,91.34% 19.34%,92.99% 21.27%,94.25% 23.48%,95.39% 25.74%,96.21% 28.14%,96.68% 30.66%,97.46% 33.02%,97.45% 35.61%,97.87% 38.01%,97.94% 40.46%,97.88% 42.90%,97.94% 45.28%,97.52% 47.67%)",
  "balloon-12": "polygon(95.94% 50.00%,97.00% 52.31%,97.85% 54.71%,98.06% 57.13%,98.05% 59.56%,97.53% 61.91%,96.98% 64.25%,95.84% 66.40%,94.98% 68.63%,96.59% 72.04%,97.70% 75.50%,98.23% 78.91%,98.19% 82.20%,97.62% 85.32%,96.54% 88.19%,94.99% 90.77%,93.00% 93.00%,90.43% 94.61%,87.22% 95.36%,82.22% 93.45%,80.05% 94.98%,77.65% 96.13%,75.07% 96.90%,72.04% 96.59%,68.67% 95.08%,65.99% 94.69%,64.02% 96.20%,61.68% 96.64%,59.28% 96.66%,56.76% 95.54%,54.30% 93.69%,52.22% 95.17%,50.00% 96.24%,47.71% 96.70%,45.41% 96.63%,43.18% 95.95%,41.10% 94.76%,38.99% 93.97%,35.87% 96.59%,33.05% 97.38%,30.39% 97.34%,27.96% 96.59%,25.89% 95.10%,23.03% 95.00%,18.70% 96.84%,15.23% 96.88%,12.19% 96.07%,9.29% 94.91%,7.07% 92.93%,5.39% 90.43%,4.01% 87.74%,3.20% 84.71%,2.65% 81.64%,2.56% 78.44%,3.10% 75.07%,4.42% 71.56%,4.73% 68.75%,3.77% 66.54%,2.72% 64.34%,2.18% 61.98%,1.95% 59.56%,1.94% 57.13%,2.46% 54.68%,3.00% 52.31%,4.06% 50.00%,4.32% 47.76%,3.27% 45.40%,2.44% 42.95%,1.95% 40.44%,1.68% 37.90%,1.94% 35.42%,2.52% 33.01%,3.32% 30.67%,4.42% 28.44%,4.45% 25.65%,3.43% 22.09%,3.16% 18.70%,3.20% 15.29%,4.01% 12.26%,5.16% 9.36%,7.07% 7.07%,9.57% 5.39%,12.58% 4.41%,16.38% 4.67%,21.42% 7.23%,23.92% 6.49%,26.13% 5.35%,28.49% 4.51%,31.17% 4.55%,34.01% 5.31%,37.35% 8.28%,39.43% 7.81%,41.32% 6.34%,43.36% 5.26%,45.55% 4.79%,47.80% 5.24%,50.00% 6.30%,52.03% 8.59%,54.22% 7.12%,56.59% 5.57%,58.98% 4.84%,61.31% 4.84%,63.45% 5.65%,65.48% 6.75%,67.58% 7.56%,71.30% 4.97%,74.30% 4.54%,76.92% 5.09%,79.09% 6.47%,84.77% 3.12%,88.45% 3.15%,91.39% 4.33%,93.80% 6.20%,95.36% 8.88%,96.54% 11.81%,97.05% 15.11%,97.35% 18.36%,96.83% 21.93%,95.55% 25.65%,95.03% 28.70%,96.11% 30.90%,96.90% 33.22%,97.47% 35.60%,97.53% 38.09%,97.55% 40.54%,96.75% 43.06%,95.92% 45.48%,94.87% 47.80%)"
};
function usableDays(config) {
  if (!config) return 0;
  if (config.mode === 'preview') return 12;
  if (config.mode !== 'calendar' || !/^\d{4}-\d{2}-\d{2}$/.test(config.startDate) || !config.timeZone) throw Error("カレンダーの設定を確認してください。");
  const start = Date.parse(config.startDate + 'T00:00:00Z');
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== config.startDate) throw Error("開始日を確認してください。");
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: config.timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const number = type => Number(parts.find(item => item.type === type).value);
  const today = Date.UTC(number('year'), number('month') - 1, number('day'));
  return Math.max(0, Math.min(12, 1 + Math.round((today - start) / 86400000)));
}
// Preview progress lives in this page. Gallery links may start at an opened window.
const practiceQuery = new URLSearchParams(window.location.search);
const solidDoors = practiceQuery.get('doors') !== 'original';
const isPractice = practiceQuery.get('practice') === '1';
const previewDay = isPractice ? Number(practiceQuery.get('day')) : 0;
let practiceCount = isPractice && practiceQuery.get('finale') === '1' ? 11 : Number.isInteger(previewDay) && previewDay >= 1 && previewDay <= 12 ? previewDay - 1 : 0;
function storageKey(s) {
  if (s.mode === 'preview') return null;
  return ['christmas-wishes-socks-days-v1', s.mode, s.startDate, s.timeZone].join('/');
}
const visitCounts = new Map();
function readCount(k) {
  if (k === null) return practiceCount;
  try {
    const raw = window.localStorage.getItem(k);
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isInteger(n) && n >= 0 && n <= 12) return n;
    }
  } catch (err) {/* The host can disable persistent storage. */}
  return visitCounts.get(k) || 0;
}
function storeCount(k, n) {
  if (k === null) {
    practiceCount = n;
    return;
  }
  visitCounts.set(k, n);
  try {
    window.localStorage.setItem(k, String(n));
  } catch (err) {/* Session progress is still available. */}
}
if (isPractice && practiceQuery.get('view') === 'collection') practiceCount = 12;
const DAYS = Array.from({
  length: 12
}, (_, i) => i + 1);
// Width and height of each die cut as fractions of its own bay.
const WINDOWS = [[.99, .97], [.94, .985], [.99, .96], [.97, .985], [.99, .985], [.965, .985], [.99, .88], [.94, .97], [.99, .97], [.99, .97], [.94, .985], [.99, .975]];
const CHIMNEY = [0.6967930029154519, 0.11494252873563218, 0.09037900874635568]; // left / sheet width, top / roof height, width / sheet width
const SNOW_PADS = [0.08076923076923077, 0.07878787878787878, 0.08108108108108109, 0.08038585209003216, 0.07973421926910298, 0.08, 0.08, 0.07958477508650519, 0.07964601769911504, 0.0784313725490196, 0.07861635220125786, 0.08178438661710037];
// Horizontal lane, starting progress and ink of each falling paper dot.
const WEATHER_DOTS = [[5, 9, 0], [18, 29, 2], [33, 14, 1], [59, 3, 0], [78, 24, 3], [94, 7, 1], [1, 36, 1], [97, 30, 0], [6, 52, 3], [92, 48, 2], [2, 68, 0], [98, 70, 1], [5, 87, 2], [94, 92, 3], [23, 65, 0], [69, 79, 1], [83, 53, 3], [38, 97, 2]];
// Stable offsets spread the flakes over the whole background on the first frame.
const SNOWFLAKES = Array.from({
  length: 54
}, (_, i) => {
  const depth = i % 4,
    phase = (i * 23 + 11) % 97,
    seconds = 15.6 - depth * 1.35 + i % 3 * .35;
  return {
    left: (i * 39 + 6) % 101 + '%',
    width: 3 + depth,
    opacity: .65 + depth * .10,
    '--still': phase + '%',
    '--drift': (i % 2 ? 1 : -1) * (7 + i % 9) + 'px',
    animationDuration: seconds + 's',
    animationDelay: -phase * seconds / 100 + 's'
  };
});
const TREE_DOTS = [[66, 17], [45, 32], [75, 39], [33, 51], [58, 60], [16, 72], [79, 77]];
// Stars sit in the free margins around a row of nails, a cup, or a tall case.
const css = `
*{box-sizing:border-box}
.cw{position:relative;isolation:isolate;width:100%;height:100%;overflow:hidden;background:#c9dde6;color:#391827;font:500 15px/1.35 -apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif;touch-action:manipulation;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}
.cw button{font:inherit;color:inherit;cursor:pointer}
.entry-prompt{position:absolute;inset:0;z-index:12;display:grid;align-items:end;justify-items:center;padding:0 calc(26px + env(safe-area-inset-right,0px)) calc(max(46px,5.5%) + env(safe-area-inset-bottom,0px)) calc(26px + env(safe-area-inset-left,0px))}
.entry-prompt button{max-width:100%;overflow-wrap:anywhere;border:1px solid #695147;background:#fff5d7;border-radius:2em;padding:10px 23px;min-height:44px;box-shadow:0 2px 4px #3e28352c}
.cw img{display:block;-webkit-user-drag:none}
.landscape,.weather,.board-space{position:absolute;inset:0;pointer-events:none}
.landscape{width:100%;height:100%;object-fit:cover}
.weather{overflow:hidden;container-type:size;--travel:100cqh}
.weather img,.board .layer{position:absolute;pointer-events:none}
.bubble,.confetti{position:absolute;aspect-ratio:1;will-change:transform}
.roof-sky{position:absolute;top:0;left:0;width:100%;pointer-events:none}
.bubble-lane{position:absolute;top:50%;aspect-ratio:1;--sway:min(5.4cqw,23px);--lift:min(20cqh,21px);animation:bubble-sway 2.7s ease-in-out -.65s infinite alternate}
.bubble-lane:first-child{left:18%;width:min(10.5%,44cqh)}
.bubble-lane:last-child{left:81%;width:min(14.5%,56cqh);--sway:min(4.6cqw,21px);--lift:min(18cqh,20px);animation-duration:3.1s;animation-delay:-3.3s}
.bubble{inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;border-radius:50%;background:radial-gradient(ellipse 13% 6% at 31% 19%,#fffd 10%,#fff0 100%),radial-gradient(ellipse at 38% 30%,#f8fdff12 32%,#a2d8ed15 60%,#7f82a133 83%,#e8d6ff54 96%);filter:drop-shadow(0 1px 1px #475e772c);animation:bubble-rise 2.05s ease-in-out -1.13s infinite alternate}
.bubble-lane:last-child .bubble{animation-duration:2.55s;animation-delay:-.38s}
@keyframes bubble-sway{from{transform:translate(calc(-50% - var(--sway)),-50%)}to{transform:translate(calc(-50% + var(--sway)),-50%)}}
@keyframes bubble-rise{from{transform:translateY(var(--lift))}to{transform:translateY(calc(-1 * var(--lift)))}}
.flake,.confetti{top:0;animation:dot-fall linear infinite}
.confetti{border-radius:50%;mask-size:100% 100%;-webkit-mask-size:100% 100%}
@keyframes dot-fall{0%{transform:translate3d(0,-105%,0)}52%{transform:translate3d(var(--drift),calc(var(--travel)*.52),0)}100%{transform:translate3d(0,calc(var(--travel) + 4px),0)}}
.board-space{left:env(safe-area-inset-left,0px);right:env(safe-area-inset-right,0px);top:env(safe-area-inset-top,0px);bottom:env(safe-area-inset-bottom,0px);display:grid;place-items:center}
.board{position:relative;isolation:isolate;pointer-events:none}
.layer{object-fit:fill}.paper,.hardware,.metal{position:absolute;inset:0;pointer-events:none}
.cw{overflow:clip}
.metal{width:0;height:0;right:auto;bottom:auto}
.house-base{filter:drop-shadow(0 1px 1px #42162621)}
.hardware .layer{object-fit:fill}
.felt-tree>img{width:100%;height:100%}
.felt-tree i{position:absolute;width:10.7%;aspect-ratio:1;border-radius:50%;background:#fff7ee;box-shadow:0 .4px .5px #26362985;transform:translate(-50%,-50%)}
.felt-tree i:nth-of-type(3n){background:#ffc3db}
.pendant{position:absolute;transform-origin:0 0;pointer-events:none;animation:pendulum var(--period) cubic-bezier(.45,0,.55,1) var(--phase) infinite alternate}
@keyframes pendulum{from{transform:rotate(var(--lo))}to{transform:rotate(var(--hi))}}
@media(prefers-reduced-motion:reduce){.cw .pendant{animation:none!important;transform:rotate(0)}}
.day{position:absolute;margin:0;border:0;padding:0;background:transparent;appearance:none;touch-action:none;pointer-events:auto;perspective:650px;transition:top .8s cubic-bezier(.2,.75,.2,1),left .8s cubic-bezier(.2,.75,.2,1),width .8s,height .8s,transform .8s}
.day .face,.day .card{position:absolute;inset:0}
.day .face{filter:drop-shadow(0 .8px .5px #642c3d38);transform-origin:8% 50%}
.day .frame{position:absolute;inset:0;width:100%;height:100%;object-fit:fill;pointer-events:none}
/* Thin white lacquer over moulded rails, lit from the upper left. */
.door-front{display:block;container-type:size;background:linear-gradient(144deg,#fff 10%,#eeeff0 56%,#bec1c5)}
.door-lip,.door-board,.door-moulding,.door-grain,.door-knob{position:absolute;display:block}
.door-lip{inset:.65% .8% 1.45%;background:linear-gradient(142deg,#fff 6%,#fcfcfc 75%,#e2e3e4)}
.door-board{inset:2% 2.1% 2.8%;background:linear-gradient(122deg,#f9f9f9,#fefefd 30%,#fbfbfb 76%,#f5f5f5)}
.door-moulding{inset:0;width:100%;height:100%}
.door-grain{inset:0;background-size:115% auto;filter:grayscale(1) brightness(.75) contrast(1.6);opacity:.055;mix-blend-mode:multiply}
.door-knob{left:88%;top:51%;width:4.1%;aspect-ratio:1;transform:translate(-50%,-50%);border-radius:50%;
 background:radial-gradient(circle at 35% 28%,#faedcc 0%,#dfc48e 31%,#b6955d 66%,#896d47 100%);
 box-shadow:.35cqw .65cqw .6cqw #5c4a3440}
.day.has-solid-door .paper-seat{background:#a5a4a4;opacity:.28}
.day.has-solid-door[data-current]:not(.dragging):not(.tearing) .flap{animation:door-ajar 3.3s ease-in-out infinite}
.day.has-solid-door{perspective-origin:var(--jamb-x) 50%}
.day.has-solid-door .flap{transform-origin:var(--jamb-x) 50%}
.door-jamb{position:absolute;inset:0;pointer-events:none;clip-path:inset(0 calc(100% - var(--jamb-x) - .25%) 0 0)}
.door-jamb+.flap .face{clip-path:inset(0 0 0 var(--jamb-x))}
.door-jamb+.flap .flap-back{clip-path:inset(0 var(--jamb-x) 0 0)}
@keyframes door-ajar{0%,25%,90%,100%{transform:rotateY(0deg)}60%{transform:rotateY(-6deg)}}
.day.has-solid-door .paper-stock{background:linear-gradient(var(--shade-angle,90deg),#d6d7d9,#f3f3f4 13%,#fcfcfb 45%,#f6f6f6)}
.day.has-solid-door.retiring .paper-stock{clip-path:none;transition:none}
.day .card,.day .peek{overflow:hidden}.day .card-print{display:block;width:100%;height:100%;pointer-events:none}.day .face .number-art{position:absolute;object-fit:contain;transform:translate(-50%,-100%);pointer-events:none}.day .peek{position:absolute;inset:0;opacity:0}.day.dragging .peek{opacity:1}
/* Three contiguous portions of the same print flex around its free edge. */
.day[data-hinge="left"]{--fixed:inset(0 34% 0 0);--middle:inset(0 15% 0 65.7%);--tip:inset(0 0 0 84.7%);--bend-origin:66% 50%;--tip-origin:85% 50%;--flex-x:0;--flex-y:-1}
.day[data-hinge="right"]{--fixed:inset(0 0 0 34%);--middle:inset(0 65.7% 0 15%);--tip:inset(0 84.7% 0 0);--bend-origin:34% 50%;--tip-origin:15% 50%;--flex-x:0;--flex-y:1}
.day[data-hinge="top"]{--fixed:inset(0 0 34% 0);--middle:inset(65.7% 0 15% 0);--tip:inset(84.7% 0 0 0);--bend-origin:50% 66%;--tip-origin:50% 85%;--flex-x:1;--flex-y:0}
.lifting-face{perspective:420px}
.lifting-face>.frame{clip-path:var(--fixed)}
.paper-bend,.paper-tip{position:absolute;inset:0;pointer-events:none;transform-style:preserve-3d;transform-origin:var(--bend-origin);--bend-angle:13deg;animation:edge-lift 2.9s ease-in-out -.55s infinite}
.paper-tip{transform-origin:var(--tip-origin);--bend-angle:23deg}
.paper-bend>.frame{clip-path:var(--middle)}
.paper-tip>.frame{clip-path:var(--tip)}
.paper-seat{position:absolute;inset:0;pointer-events:none;background:#82395a;opacity:.48}
@keyframes edge-lift{0%,18%,94%,100%{transform:rotate3d(var(--flex-x),var(--flex-y),0,0deg)}55%{transform:rotate3d(var(--flex-x),var(--flex-y),0,var(--bend-angle))}}
.day:is(.dragging,.tearing) .paper-seat{visibility:hidden}
.day:is(.dragging,.tearing) .paper-bend,.day:is(.dragging,.tearing) .paper-tip{animation:none}
.day:focus{outline:none}
.day:focus-visible .card-print,.day:focus-visible .number-art{filter:brightness(1.08)}
.day:is(.dragging,.tearing){clip-path:none!important;z-index:3!important}
.flap{position:absolute;inset:0;pointer-events:none;transform-style:preserve-3d;transform-origin:var(--hinge,left center);transform:rotate3d(var(--axis-x,0),var(--axis-y,1),0,var(--angle,0deg))}
.day.tearing .flap{transition:transform var(--open-time,420ms) cubic-bezier(.2,.8,.3,1)}
.flap .face,.flap-back{position:absolute;inset:0;backface-visibility:hidden;-webkit-backface-visibility:hidden}

.flap-back{transform:rotate3d(var(--axis-x,0),var(--axis-y,1),0,180deg)}
.back-cut,.paper-stock{position:absolute;inset:0}
.back-cut{transform:var(--mirror,scaleX(-1))}
.paper-stock{background:linear-gradient(var(--shade-angle,90deg),#e4d6df,#fffafb 19%,#f5ebf1);clip-path:inset(0)}
.day.retiring .paper-stock{clip-path:var(--retire);transition:clip-path .22s ease-in .06s}
.window-snow{position:absolute;overflow:visible;z-index:4;pointer-events:none}
.photo-frost{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.day .cut-depth{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
@keyframes appear{from{opacity:0;transform:scale(.8)}to{opacity:1;transform:scale(1)}}
.toast,.load{display:block;background:#fffdfd;color:#4a2035;border:1px solid #dbc1cc;border-radius:12px;text-align:center;box-shadow:0 1px 3px #45253616}
.replay{position:absolute;width:32px;height:32px;display:grid;place-items:center;padding:6px;border:1px solid #f7bad5;border-radius:50%;background:#fff9fc;color:#64334b;pointer-events:auto;z-index:2;transform:translate(-50%,-50%)}
.replay svg{width:17px;height:17px}.replay:focus-visible{outline:2px solid #632543}
.toast,.load{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);max-width:calc(100% - 54px);width:max-content;z-index:7;border-radius:12px;padding:10px 15px;pointer-events:none}
.load{pointer-events:auto}
.load button{border:0;background:#f8d9e7;border-radius:16px;margin-left:8px;padding:4px 9px}
.viewer{-webkit-backdrop-filter:blur(5px);backdrop-filter:blur(5px);position:absolute;inset:0;z-index:6;display:flex;align-items:center;justify-content:center;background:rgba(43,31,47,.66);padding:calc(40px + env(safe-area-inset-top,0px)) calc(25px + env(safe-area-inset-right,0px)) calc(40px + env(safe-area-inset-bottom,0px)) calc(25px + env(safe-area-inset-left,0px));animation:appear .22s ease;touch-action:none}
.album{width:100%;height:100%;max-width:580px;display:flex;flex-direction:column;align-items:center;gap:9px}
.photo-stage{flex:1;min-height:0;display:grid;place-items:center;width:100%;container-type:size}
.snow-casement{display:block;position:relative;line-height:0}
.snow-casement img{display:block;width:auto;height:auto;max-width:calc(100cqw - 8px);max-height:calc(100cqh - 32px);object-fit:contain}
.viewer.gift-view{background:transparent;backdrop-filter:none;-webkit-backdrop-filter:none;animation:none;isolation:isolate}
.day .gift-lining{background-color:#fff}
.gift-lining[data-lining="cream"]{background-color:#fef6e1;background-image:var(--window-paper)}
.gift-lining[data-lining]{background-size:360% auto;background-repeat:no-repeat;background-position:0% 25%}
.day[data-day="2"] .gift-lining[data-lining]{background-position:50% 55%}
.day[data-day="3"] .gift-lining[data-lining]{background-position:100% 75%}
.day[data-day="4"] .gift-lining[data-lining]{background-position:28% 84%}
.day[data-day="5"] .gift-lining[data-lining]{background-position:79% 10%}
.day[data-day="6"] .gift-lining[data-lining]{background-position:43% 36%}
.day[data-day="7"] .gift-lining[data-lining]{background-position:9% 65%}
.day[data-day="8"] .gift-lining[data-lining]{background-position:65% 42%}
.day[data-day="9"] .gift-lining[data-lining]{background-position:26% 76%}
.day[data-day="10"] .gift-lining[data-lining]{background-position:71% 61%}
.day[data-day="11"] .gift-lining[data-lining]{background-position:34% 47%}
.day[data-day="12"] .gift-lining[data-lining]{background-position:54% 68%}
.gift-star{position:absolute;aspect-ratio:1;background:#171717;pointer-events:none;clip-path:polygon(50% 0,61% 36%,100% 36%,69% 59%,81% 96%,50% 73%,19% 96%,31% 59%,0 36%,39% 36%)}
.auto-gift .bar,.auto-gift .pager{visibility:hidden}
.auto-gift:focus{outline:none}
.gift-view .photo-stage{position:relative}
.gift-display,.day .gift-cutout{position:absolute;left:50%;top:50%;transform:translate(var(--gift-x,-50%),var(--gift-y,-50%));pointer-events:none}
.gift-display{width:max-content;line-height:0}
.gift-display img{display:block;width:auto;height:auto;max-width:min(88cqw,500px);max-height:70cqh;filter:drop-shadow(1px 2px 1px rgba(69,47,32,.16)) drop-shadow(1px 4px 4px rgba(69,47,32,.12))}
.day .gift-cutout{display:block;width:auto;height:auto;max-width:91%;max-height:75%;top:51.5%}
.day .gift-cutout.socks{max-width:80%;max-height:77%}
.gift-display.socks img{max-width:min(77cqw,360px);max-height:min(65cqh,390px)}
.viewer-frame{position:absolute;inset:-21px -4.5px -6.5px;pointer-events:none;border-image-slice:22% 13% 17%;border-image-width:37px 26px 28px;border-image-repeat:stretch}
.bar{width:100%;display:flex;justify-content:flex-end}
.album button{width:44px;height:44px;border:0;background:transparent;padding:0;display:grid;place-items:center;color:#402038}
.album button svg{width:41px;height:41px;display:block}
.album button:active:not(:disabled) svg{transform:translateY(1px) rotate(-3deg)}
.album button:focus-visible{outline:2px dashed #ffcae3;outline-offset:2px;border-radius:40%}
.pager{display:flex;gap:12px}
.pager button:disabled{opacity:.4}
.sr{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden;white-space:nowrap}
@media(prefers-reduced-motion:reduce){.cw *,.cw *::after{animation-duration:.001s!important;animation-iteration-count:1!important;transition-duration:.001s!important}.cw .bubble-lane{animation:none!important;transform:translate(-50%,-50%)}.cw .bubble{animation:none!important;transform:none}.cw .paper-bend,.cw .paper-tip{animation:none!important;transform:rotate3d(var(--flex-x),var(--flex-y),0,var(--bend-angle))}.cw .day:is(.dragging,.tearing) :is(.paper-bend,.paper-tip){transform:none}.cw :is(.flake,.confetti){animation:none!important;bottom:auto;top:var(--still)}}
`;
const DOT_INKS = ['#ff80b2', '#a1dfed', '#ffd0e1', '#e15497'];
function Weather({
  src
}) {
  return <div className="weather" aria-hidden="true">
    {SNOWFLAKES.map((style, i) => <img className="flake" key={'snow' + i} src={src('snow')} alt="" style={style} />)}
    {WEATHER_DOTS.map(([x, phase, ink], i) => {
      const seconds = 7.6 + i % 4 * .7,
        diameter = [8, 10, 7, 9][i % 4];
      return <i key={i} className="confetti" style={{
        left: x + '%',
        width: diameter,
        height: diameter,
        backgroundColor: DOT_INKS[ink],
        maskImage: 'url(' + src('dot') + ')',
        WebkitMaskImage: 'url(' + src('dot') + ')',
        '--still': phase + '%',
        animationDuration: seconds + 's',
        animationDelay: -phase * seconds / 100 + 's',
        '--drift': (i % 2 ? 5 : -5) + 'px'
      }} />;
    })}
  </div>;
}
function HouseDots({
  box,
  height
}) {
  const eave = height * 0.237,
    circles = [];
  const [left, top, width] = CHIMNEY,
    pitch = width * 900 / 3,
    firstY = top * eave + pitch * .5;
  for (let col = 0; col < 3; col++) {
    const x = left * 900 + (col + .5) * pitch,
      roofLine = eave * (x / 450 - 1);
    for (let y = firstY; y < roofLine - 5; y += pitch) circles.push(<circle data-chimney-dot="" key={'c' + col + '-' + y} cx={x} cy={y} r="5" />);
  }
  return <svg className="layer" aria-hidden="true" viewBox={'0 0 900 ' + height} style={{
    ...box,
    position: 'absolute'
  }}>
    <defs><pattern id="wall-polka" patternUnits="userSpaceOnUse" x="42" y={eave} width="94" height="104">
      <circle cx="23.5" cy="26" r="8.5" fill="#faf9d8" />
      <circle cx="70.5" cy="78" r="8.5" fill="#faf9d8" />
    </pattern></defs>
    <rect x="42" y={eave} width="816" height={height - eave} fill="url(#wall-polka)" />
    <g className="chimney-dots" fill="#fff">{circles}</g>
  </svg>;
}
// Use the same 100-unit silhouette for the ink, the joinery and the opening.
const doorProfiles = Object.fromEntries(Object.entries(SHAPES).map(([slot, polygon]) => {
  const outline = Array.from(polygon.matchAll(/([\d.]+)% ([\d.]+)%/g), ([, x, y]) => ({
    x: Number(x),
    y: Number(y)
  }));
  // The straight pivot must meet solid stock across the left contour's middle, even on an oval.
  const leftEdge = Math.max(...outline.filter(p => p.x < 50 && p.y >= 36 && p.y <= 64).map(p => p.x));
  return [slot, {
    outline,
    jambX: 50 + (leftEdge - 50) * .955 + 1.15
  }];
}));
function closedPencilCurve(points) {
  const path = new Path2D();
  const last = points[points.length - 1];
  path.moveTo((last.x + points[0].x) / 2, (last.y + points[0].y) / 2);
  points.forEach((p, i) => {
    const next = points[(i + 1) % points.length];
    path.quadraticCurveTo(p.x, p.y, (p.x + next.x) / 2, (p.y + next.y) / 2);
  });
  path.closePath();
  return path;
}
function drawDoorMoulding(canvas, day) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(canvas.width / 100, 0, 0, canvas.height / 100, 0, 0);
  ctx.clearRect(0, 0, 100, 100);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const {
    outline
  } = doorProfiles['balloon-' + day];
  const profile = closedPencilCurve(outline);
  function insetProfile(amount) {
    const scale = 1 - amount / 50;
    const path = new Path2D();
    path.addPath(profile, new DOMMatrix([scale, 0, 0, scale, amount, amount]));
    return path;
  }
  function stroke(path, width, color, dx = 0, dy = 0) {
    ctx.save();
    ctx.translate(dx, dy);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke(path);
    ctx.restore();
  }
  function bead(path, width = 1) {
    stroke(path, width + .58, 'rgba(100,96,101,.32)', .36, .74);
    stroke(path, width, '#eae9e9');
    stroke(path, width * .64, '#fff', -.28, -.34);
  }
  function detail(d, width = .82) {
    bead(new Path2D(d), width);
  }
  function recessedPanel(d) {
    const shape = new Path2D(d);
    ctx.save();
    ctx.clip(shape);
    const paint = ctx.createLinearGradient(21, 14, 69, 87);
    paint.addColorStop(0, '#f0f0ef');
    paint.addColorStop(.67, '#f8f8f7');
    paint.addColorStop(1, '#fcfcfa');
    ctx.fillStyle = paint;
    ctx.fill(shape);
    // The lip casts a narrow shadow onto the top and left of the painted recess.
    stroke(shape, 2.8, '#fffefd', -.56, -.64);
    stroke(shape, 1.65, '#cccac9', .55, .64);
    stroke(shape, .58, '#dedcdb');
    ctx.restore();
  }
  // A narrow pen ribbon. The drift and nib pressure repeat on replay, including at the join.
  function inkEdge() {
    const outside = [],
      inside = [];
    outline.forEach((p, i) => {
      const prev = outline[(i + outline.length - 1) % outline.length];
      const next = outline[(i + 1) % outline.length];
      const dx = next.x - prev.x,
        dy = next.y - prev.y,
        length = Math.hypot(dx, dy) || 1;
      const nx = dy / length,
        ny = -dx / length;
      const t = 2 * Math.PI * i / outline.length,
        phase = day * 1.7;
      const drift = .49 * Math.sin(7 * t + phase) + .24 * Math.sin(13 * t - phase);
      const halfNib = .72 + .135 * Math.sin(3 * t + phase) + .075 * Math.cos(9 * t - phase);
      const x = 50 + (p.x - 50) * .955 + nx * drift;
      const y = 50 + (p.y - 50) * .955 + ny * drift;
      outside.push({
        x: x + nx * halfNib,
        y: y + ny * halfNib
      });
      inside.push({
        x: x - nx * halfNib,
        y: y - ny * halfNib
      });
    });
    const ribbon = closedPencilCurve(outside);
    ribbon.addPath(closedPencilCurve(inside));
    ctx.fillStyle = '#282425';
    ctx.fill(ribbon, 'evenodd');
  }
  function panel(rim) {
    const outer = insetProfile(rim),
      inner = insetProfile(rim + 2.35);
    const face = ctx.createLinearGradient(12, 4, 81, 95);
    face.addColorStop(0, '#eae9ea');
    face.addColorStop(.27, '#f6f5f5');
    face.addColorStop(.79, '#fbfbfa');
    face.addColorStop(1, '#f0f0ef');
    ctx.fillStyle = face;
    ctx.fill(outer);
    bead(outer, 1.25);
    stroke(inner, .96, 'rgba(112,107,110,.34)', -.21, -.36);
    stroke(inner, .76, '#fff', .18, .38);
    return inner;
  }
  // Spacing follows the length of the actual frame, including each lobe and return.
  function pearlRail(inset, gap) {
    const scale = 1 - inset / 50;
    const points = outline.map(({
      x,
      y
    }) => ({
      x: inset + x * scale,
      y: inset + y * scale
    }));
    const lengths = points.map((p, i) => {
      const q = points[(i + 1) % points.length];
      return Math.hypot(q.x - p.x, q.y - p.y);
    });
    const length = lengths.reduce((a, b) => a + b, 0),
      step = length / Math.round(length / gap);
    let distance = step / 2;
    lengths.forEach((side, i) => {
      const p = points[i],
        q = points[(i + 1) % points.length];
      for (; distance < side; distance += step) {
        const f = distance / side,
          x = p.x + (q.x - p.x) * f,
          y = p.y + (q.y - p.y) * f;
        ctx.beginPath();
        ctx.arc(x + .23, y + .42, .68, 0, 2 * Math.PI);
        ctx.fillStyle = '#c4bfc0';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y, .66, 0, 2 * Math.PI);
        ctx.fillStyle = '#fff';
        ctx.fill();
      }
      distance -= side;
    });
  }
  function rosette(x, y, r, count = 6) {
    ctx.save();
    ctx.translate(x, y);
    const petal = new Path2D();
    petal.moveTo(0, -r * .13);
    petal.bezierCurveTo(-r * .36, -r * .43, -r * .25, -r * .81, 0, -r);
    petal.bezierCurveTo(r * .25, -r * .81, r * .36, -r * .43, 0, -r * .13);
    for (let i = 0; i < count; i++) {
      const path = new Path2D();
      path.addPath(petal, new DOMMatrix().rotate(i * 360 / count));
      bead(path, .72);
    }
    const heart = new Path2D();
    heart.arc(0, 0, r * .13, 0, Math.PI * 2);
    bead(heart, .8);
    ctx.restore();
  }
  inkEdge();
  if (day === 3) {
    // The two recessed panels follow the waves of the top and bottom rails.
    recessedPanel('M14 15C24 14 29 20 35 20Q41 20 47.6 16V84Q41 80 35 80C29 80 24 86 14 85Z');
    recessedPanel('M52.4 16Q59 20 65 20C71 20 76 14 86 15V85C76 86 71 80 65 80Q59 80 52.4 84Z');
    return;
  }
  if (day === 4) {
    // Shaker proportions: a tall upper field, a shorter lower one, and a solid midrail.
    recessedPanel('M23 13H77Q79 17 84 19V57H16V19Q21 17 23 13Z');
    recessedPanel('M16 63H84V80Q80 82 77 87H23Q20 82 16 80Z');
    return;
  }
  if (day === 11) {
    // Mirror the outlines, keeping the light on the same side of all six panels.
    const rows = [{
      top: 12,
      bottom: 38,
      path: 'M13.5 38V35C16 22 30 13 47.8 12V38Z'
    }, {
      top: 42,
      bottom: 63,
      path: 'M13.5 42H47.8V63H13.5Z'
    }, {
      top: 67,
      bottom: 88,
      path: 'M13.5 67H47.8V88H13.5Z'
    }];
    const reflect = new DOMMatrix([-1, 0, 0, 1, 100, 0]);
    for (const {
      top,
      bottom,
      path
    } of rows) {
      const left = new Path2D(path),
        right = new Path2D();
      right.addPath(left, reflect);
      const inset = 1.8,
        scaleX = 1 - 2 * inset / (47.8 - 13.5),
        scaleY = 1 - 2 * inset / (bottom - top);
      const leftTrim = new Path2D(),
        rightTrim = new Path2D();
      leftTrim.addPath(left, new DOMMatrix([scaleX, 0, 0, scaleY, 13.5 * (1 - scaleX) + inset, top * (1 - scaleY) + inset]));
      rightTrim.addPath(leftTrim, reflect);
      recessedPanel(left);
      recessedPanel(right);
      bead(leftTrim, .56);
      bead(rightTrim, .56);
    }
    return;
  }
  if (day === 12) {
    // Three small Craftsman upper panels share a shallow arched head.
    recessedPanel('M16 20Q26 17 36 16V36H16Z');
    recessedPanel('M40 15.6Q50 14.5 60 15.6V36H40Z');
    recessedPanel('M64 16Q74 17 84 20V36H64Z');
    recessedPanel('M16 42H84V82Q84 85 81 85H19Q16 85 16 82Z');
    return;
  }
  if (day === 8) {
    // Retain the proportions and flower of the approved oval.
    const oval = new Path2D('M50 0C78 0 100 22 100 50S78 100 50 100S0 78 0 50S22 0 50 0Z');
    for (const [x, y, w, h] of [[14, 10, 72, 80], [19, 16, 62, 68]]) {
      const path = new Path2D();
      path.addPath(oval, new DOMMatrix([w / 100, 0, 0, h / 100, x, y]));
      bead(path, 1.2);
      const groove = new Path2D();
      groove.addPath(oval, new DOMMatrix([(w - 4) / 100, 0, 0, (h - 4) / 100, x + 2, y + 2]));
      stroke(groove, .78, '#cccacc');
    }
    rosette(50, 28, 6);
    detail('M34 71Q50 77 66 71');
    return;
  }
  const rim = [0, 9, 8, 8, 9, 11, 8, 8, 0, 10, 7, 8, 11][day];
  const field = panel(rim);
  if (day === 5) pearlRail((rim + 2) / 2, 7);
  if ([1, 7, 9].includes(day)) bead(insetProfile(rim + 5.3), .84);
  ctx.save();
  ctx.clip(day === 1 ? insetProfile(rim + 5.3) : field);
  switch (day) {
    case 1:
      detail('M50 0V100 M0 50H100', 1.33);
      break;
    case 2:
      // The arched head receives all three full-height stiles.
      for (const x of [33, 50, 67]) detail('M' + x + ' 2V98', 1.05);
      break;
    case 6:
      detail('M50 0V100', 1.35);
      detail('M0 36H100 M0 64H100', 1.04);
      break;
    case 10:
      detail('M48 0V100M0 69H100', 1.24);
      break;
  }
  ctx.restore();
}
function SolidDoor({
  day,
  mask,
  grain
}) {
  const carving = useRef(null);
  useLayoutEffect(() => {
    drawDoorMoulding(carving.current, day);
  }, [day]);
  return <span className="frame door-front" style={mask} aria-hidden="true">
  <span className="door-lip" style={mask} />
  <span className="door-board" style={mask} />
  <canvas className="door-moulding" ref={carving} width="360" height="360" />
  <span className="door-grain" style={{
      backgroundImage: 'url(' + grain + ')',
      backgroundPosition: day * 17 + '% ' + day * 23 + '%'
    }} />
  <span className="door-knob" />
 </span>;
}
// The original Christmas blind box uses a 150° hinge turn followed by the last paper joint releasing.
function setHinge(button, edge) {
  const top = edge === 'top',
    right = edge === 'right';
  button.style.setProperty('--hinge', top ? 'center top' : right ? 'right center' : 'left center');
  button.style.setProperty('--axis-x', top ? '1' : '0');
  button.style.setProperty('--axis-y', top ? '0' : '1');
  button.style.setProperty('--mirror', top ? 'scaleY(-1)' : 'scaleX(-1)');
  button.style.setProperty('--retire', top ? 'inset(0 0 100% 0)' : right ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)');
  button.style.setProperty('--shade-angle', top ? '180deg' : right ? '270deg' : '90deg');
}
function foldTo(button, edge, degrees) {
  button.style.setProperty('--angle', (edge === 'left' ? -degrees : degrees) + 'deg');
}
function Icon({
  name
}) {
  if (name === 'replay') return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1.6 7.2M4 4v6h6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  const paper = 'M22 3.5C30.7 2.5 39.6 8.6 40.3 18.9C41.8 29.8 35.7 38.7 24.4 40C13.8 41.9 4.8 35.4 3.6 25.7C1.7 15.4 8.3 4.8 22 3.5Z';
  const arrow = 'M12.3 22.2Q12.7 21.3 14 21.4L28.2 20.9Q25 18.2 23.1 15.3Q22.5 13.8 23.9 14Q26.3 15.6 29.2 18.3L33 21.4Q33.9 22.3 32.6 23.4L25.2 29.7Q23.7 31.3 23 30.1Q22.7 29.5 23.3 28.7L28.6 23.3Q21.4 24 13.4 23.8Q11.4 23.6 12.3 22.2Z';
  const cross = 'M14 14.3Q14.4 13.1 15.7 14L29.6 27.4Q31 28.9 29.8 29.7Q29 30.4 27.8 29.2L14.4 16Q13.5 15 14 14.3ZM28.5 13.9Q30 13.1 30 14.8Q29.9 15.7 29 16.5L16 30Q14.7 31.2 14.2 29.8Q13.9 29 14.8 27.9Z';
  return <svg viewBox="0 0 44 44" aria-hidden="true"><path d={paper} fill="#ecb5cd" transform="translate(.7 1.1)" /><path d={paper} fill="#fffafc" stroke="currentColor" strokeWidth="1.4" /><path d={name === 'close' ? cross : arrow} fill="currentColor" transform={name === 'prev' ? 'translate(44 0) scale(-1 1)' : undefined} /></svg>;
}
function CardViewer({
  id,
  total,
  src,
  close,
  turn,
  giftLabel,
  giftId,
  sceneRef,
  autoReturn
}) {
  const isGift = Boolean(giftId);
  const poster = src(giftId),
    label = giftLabel || "願いごと" + id;
  const first = useRef(null),
    gesture = useRef(null),
    dialog = useRef(null),
    print = useRef(null);
  const returnGift = useRef(null);
  useEffect(() => {
    const origin = isGift ? sceneRef.current?.querySelector('[data-day="' + id + '"]') : document.activeElement;
    (isGift ? dialog : first).current?.focus({
      preventScroll: true
    });
    return () => origin?.focus?.({
      preventScroll: true
    });
  }, [id, isGift, sceneRef]);
  useLayoutEffect(() => {
    if (!isGift) return;
    const img = print.current,
      revealFrom = sceneRef.current?.querySelector('[data-day="' + id + '"] .gift-cutout');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animations = [];
    const hold = 650,
      grow = 250,
      shrinkDuration = 250;
    let timer,
      shrinking = false;
    function windowPose() {
      const from = revealFrom.getBoundingClientRect(),
        to = img.parentElement.getBoundingClientRect();
      const dx = from.x + from.width / 2 - to.x - to.width / 2,
        dy = from.y + from.height / 2 - to.y - to.height / 2;
      return 'translate(' + dx + 'px,' + dy + 'px) scale(' + from.width / to.width + ',' + from.height / to.height + ')';
    }
    function shrink() {
      if (shrinking) return;
      shrinking = true;
      clearTimeout(timer);
      if (reduced || !revealFrom || !img.naturalWidth) {
        close();
        return;
      }
      const timing = {
        duration: shrinkDuration,
        easing: 'cubic-bezier(.52,.05,.76,.56)',
        fill: 'forwards'
      };
      const motion = img.animate([{
        transform: getComputedStyle(img).transform
      }, {
        transform: windowPose()
      }], timing);
      animations.push(motion);
      motion.onfinish = close;
    }
    returnGift.current = shrink;
    function start() {
      if (reduced || !revealFrom) {
        if (autoReturn) timer = window.setTimeout(shrink, hold);
        return;
      }
      animations.push(img.animate([{
        transform: windowPose()
      }, {
        transform: 'none'
      }], {
        duration: grow,
        easing: 'cubic-bezier(.2,.72,.22,1)'
      }));
      if (autoReturn) timer = window.setTimeout(shrink, grow + hold);
    }
    if (img.complete && img.naturalWidth) start();else img.addEventListener('load', start, {
      once: true
    });
    img.addEventListener('error', close, {
      once: true
    });
    return () => {
      returnGift.current = null;
      img.removeEventListener('load', start);
      img.removeEventListener('error', close);
      clearTimeout(timer);
      for (const a of animations) {
        a.onfinish = null;
        a.cancel();
      }
    };
  }, [id, isGift, sceneRef, close, autoReturn]);
  function keys(e) {
    if (isGift) {
      if (['Escape', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        returnGift.current?.();
      }
      if (e.key === 'Tab') e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      turn(e.key === 'ArrowRight' ? 1 : -1);
    }
    if (e.key === 'Tab') {
      const nodes = Array.from(e.currentTarget.querySelectorAll('button:not(:disabled)'));
      if (nodes.length === 1 || e.shiftKey && document.activeElement === nodes[0] || !e.shiftKey && document.activeElement === nodes[nodes.length - 1]) {
        e.preventDefault();
        nodes[e.shiftKey ? nodes.length - 1 : 0].focus();
      }
    }
  }
  function viewerDown(e) {
    if (!isGift) {
      if (e.target === e.currentTarget) close();
      return;
    }
    if (!e.isPrimary || e.button !== 0) return;
    gesture.current = [e.clientX, e.clientY, e.pointerId];
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function viewerUp(e) {
    if (!isGift) return;
    const p = gesture.current;
    if (!p || p[2] !== e.pointerId) return;
    gesture.current = null;
    if (Math.hypot(e.clientX - p[0], e.clientY - p[1]) < 8) returnGift.current?.();
  }
  return <div ref={dialog} tabIndex={-1} className={isGift ? 'viewer gift-view auto-gift' : 'viewer'} role="dialog" aria-modal="true" aria-label={label} onKeyDown={keys} onPointerDown={viewerDown} onPointerUp={viewerUp} onPointerCancel={() => {
    gesture.current = null;
  }}>
   <div className="album"><div className="bar"><button ref={first} type="button" aria-label="カードを閉じる" onClick={close}><Icon name="close" /></button></div>
   <div className="photo-stage" onPointerDown={e => {
        if (isGift) return;
        gesture.current = [e.clientX, e.clientY, e.pointerId];
        e.currentTarget.setPointerCapture(e.pointerId);
      }} onPointerUp={e => {
        if (isGift) return;
        const p = gesture.current;
        gesture.current = null;
        if (!p || p[2] !== e.pointerId) return;
        const dx = e.clientX - p[0],
          dy = e.clientY - p[1];
        if (Math.abs(dx) > 32 && Math.abs(dx) > Math.abs(dy) * 1.2) turn(dx < 0 ? 1 : -1);else if (Math.hypot(dx, dy) < 8) close();
      }}>
     <span key={id} className="gift-display socks"><img ref={print} src={poster} alt={label} draggable="false" /></span></div>
   <div className="pager">{['prev', 'next'].map((v, i) => <button key={v} type="button" aria-label={i ? "次のカード" : "前のカード"} onClick={() => turn(i ? 1 : -1)} disabled={total < 2}><Icon name={v} /></button>)}</div></div></div>;
}
// Each door reveals one distinct chapter in the winter sock collection.
const gifts = ["sock-frost", "sock-robin", "sock-fir", "sock-snowman", "sock-skate", "sock-sledge", "sock-dachshund", "sock-cocoa", "sock-gingerbread", "sock-lights", "sock-mail", "sock-star"];
function Scene() {
  const [needsEntryTap, setNeedsEntryTap] = useState(false);
  const [autoReturn, setAutoReturn] = useState(false);
  const space = useRef(null),
    busy = useRef(false),
    musicRequested = useRef(false),
    pointer = useRef(null),
    tearTimer = useRef(0);
  const [size, setSize] = useState([360, 640]),
    [config, setConfig] = useState(null),
    [files, setFiles] = useState(FILES),
    [attempt, setAttempt] = useState(0),
    [issue, setIssue] = useState(''),
    [total, setTotal] = useState(0),
    [opening, setOpening] = useState(0),
    [review, setReview] = useState(0),
    [notice, setNotice] = useState(''),
    [, refresh] = useState(0);
  useLayoutEffect(() => {
    const el = space.current;
    const measure = () => setSize([el.clientWidth, el.clientHeight]);
    measure();
    const observer = new window.ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  function stopTear() {
    window.clearTimeout(tearTimer.current);
  }
  function syncMusic() {
    const sfx = window.SFX;
    if (!musicRequested.current || document.hidden || sfx?.ctx?.state !== 'running' || sfx.muted || !sfx.buffers.music || sfx.activeByKey.music) return;
    sfx.play('music', {
      minGapMs: 0
    });
    const voice = sfx.activeByKey.music;
    if (voice) voice.src.loop = true;
  }
  function requestMusic() {
    if (!config?.audio?.enabled || document.hidden || !window.SFX?.ctx) return;
    musicRequested.current = true;
    const ctx = window.SFX.ctx;
    if (ctx.state === 'suspended') ctx.resume().then(syncMusic).catch(() => {});else syncMusic();
  }
  function playTear() {
    if (config?.audio?.enabled && !document.hidden && window.SFX?.buffers.tear) window.SFX.play('tear');
  }
  const calendar = config?.calendar,
    available = usableDays(calendar);
  const complete = total === DAYS.length && opening === 0;
  useEffect(() => {
    let live = true;
    const abort = new window.AbortController();
    const timeout = setTimeout(() => {
      abort.abort();
      if (live) setIssue("読み込みに時間がかかっています。");
    }, 10000);
    async function load() {
      const response = await fetch('./game.config.json', {
        signal: abort.signal,
        cache: 'no-store'
      });
      if (!response.ok) throw Error("カレンダーを読み込めませんでした。");
      const c = await response.json();
      if (c.config_version !== '2.0' || !Array.isArray(c.images)) throw Error("カレンダーの設定を確認してください。");
      c.calendar = c.calendar || {
        mode: 'preview'
      };
      usableDays(c.calendar);
      if (live && c.audio?.enabled) window.SFX?.fromConfig(c);
      const map = {
        ...FILES
      };
      for (const row of c.images || []) {
        if (Object.prototype.hasOwnProperty.call(map, row.id) && /^(\.\/)?assets\/[\w./-]+$/.test(row.path) && !row.path.includes('..')) map[row.id] = row.path;
      }
      await Promise.all(Array.from(new Set(Object.values(map))).filter(s => s.endsWith('.webp') || s.endsWith('.png') || s.endsWith('.jpg') || s.endsWith('.jpeg')).map(s => new Promise((resolve, reject) => {
        const im = new window.Image();
        im.onload = resolve;
        im.onerror = () => reject(Error("一部の画像を読み込めませんでした。"));
        im.src = s;
      })));
      if (!live) return;
      clearTimeout(timeout);
      const key = storageKey(c.calendar),
        n = readCount(key);
      setFiles(map);
      setTotal(n);
      setIssue('');
      setConfig(c);
      const sample = Number(practiceQuery.get('photo'));
      if (isPractice && key === null && Number.isInteger(sample) && sample >= 1 && sample <= n) setReview(sample);
    }
    load().catch(err => {
      if (live) setIssue(err.name === 'AbortError' ? "読み込みに時間がかかっています。" : err.message);
      clearTimeout(timeout);
    });
    return () => {
      live = false;
      abort.abort();
      clearTimeout(timeout);
    };
  }, [attempt]);
  useEffect(() => {
    if (!calendar) return;
    function update() {
      const n = readCount(storageKey(calendar));
      if (!busy.current) {
        setTotal(n);
        setReview(day => Math.min(day, n));
      }
      refresh(t => t + 1);
    }
    const clock = setInterval(() => refresh(t => t + 1), 30000);
    window.addEventListener('storage', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(clock);
      window.removeEventListener('storage', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [calendar]);
  useEffect(() => {
    const sfx = window.SFX;
    if (!config?.audio?.enabled || !sfx?.ctx) return;
    let live = true;
    const sync = () => {
      if (!live || document.hidden) return;
      if (sfx.ctx.state === 'running') setNeedsEntryTap(false);
      syncMusic();
    };
    const stop = () => sfx.stopAll();
    musicRequested.current = true;
    if (!document.hidden) sfx.unlock().then(sync);
    // A fresh standalone browser tab can require its own trusted entry gesture.
    // Only show the entry control when there is decoded music and autoplay was blocked.
    let entryTimer;
    sfx.load('music').then(() => {
      if (!live) return;
      sync();
      entryTimer = window.setTimeout(() => {
        if (live && !document.hidden && sfx.buffers.music && sfx.ctx.state === 'suspended') setNeedsEntryTap(true);
      }, 250);
    });
    sfx.ctx.addEventListener('statechange', sync);
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', sync);
    return () => {
      live = false;
      window.clearTimeout(entryTimer);
      musicRequested.current = false;
      stop();
      sfx.ctx.removeEventListener('statechange', sync);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('pageshow', sync);
    };
  }, [config]);
  useEffect(() => () => stopTear(), []);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 1400);
    return () => clearTimeout(t);
  }, [notice]);
  function activate(day, button, fraction = 0, edge = button.dataset.hinge) {
    if (!calendar || busy.current || review) return;
    const saved = readCount(storageKey(calendar));
    if (day <= saved) {
      setTotal(saved);
      setAutoReturn(false);
      setReview(day);
      return;
    }
    if (day !== saved + 1 || day > usableDays(calendar)) {
      setNotice(day > usableDays(calendar) ? "この窓は別の日に開きます。" : "まずはこの番号から：" + (saved + 1) + '.');
      return;
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = reduced ? 32 : Math.max(90, 420 * (1 - fraction));
    busy.current = true;
    setHinge(button, edge);
    foldTo(button, edge, 150 * Math.max(.025, fraction));
    button.style.setProperty('--open-time', duration + 'ms');
    setNotice('');
    setOpening(day);
    setTotal(day);
    storeCount(storageKey(calendar), day);
    if (gifts[day - 1]) {
      setAutoReturn(true);
      setReview(day);
    }
    if (!fraction) playTear();
    // The first painted pose gives the automatic flip the same small lift as a hand-started pull.
    tearTimer.current = window.setTimeout(() => {
      foldTo(button, edge, 150);
      tearTimer.current = window.setTimeout(() => {
        button.classList.add('retiring');
        foldTo(button, edge, 161);
        tearTimer.current = window.setTimeout(() => {
          button.classList.remove('retiring');
          button.style.removeProperty('--angle');
          setOpening(0);
          busy.current = false;
        }, reduced ? 0 : 280);
      }, duration);
    }, 16);
  }
  const close = React.useCallback(() => setReview(0), []);
  function turn(step) {
    setReview(n => 1 + (n - 1 + step + total) % total);
  }
  function replay() {
    if (!calendar || calendar.mode !== 'preview') return;
    stopTear();
    busy.current = false;
    pointer.current = null;
    setOpening(0);
    setReview(0);
    setTotal(0);
    storeCount(storageKey(calendar), 0);
  }
  function pointerDown(e, day) {
    if (e.button !== 0 || busy.current || review || pointer.current) return;
    pointer.current = {
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      day,
      fraction: 0,
      edge: null
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function cancelPull(e) {
    if (pointer.current?.id !== e.pointerId) return;
    pointer.current = null;
    e.currentTarget.classList.remove('dragging');
    e.currentTarget.style.removeProperty('--angle');
  }
  function pointerMove(e, day) {
    const p = pointer.current;
    if (!p || p.id !== e.pointerId || p.day !== day || day !== total + 1 || day > available) return;
    const button = e.currentTarget,
      dx = e.clientX - p.x,
      dy = e.clientY - p.y;
    if (!p.edge) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 5) return;
      if (Math.abs(dy) > Math.abs(dx) && dy > 0) return;
      p.edge = Math.abs(dx) >= Math.abs(dy) ? dx < 0 ? 'left' : 'right' : 'top';
      setHinge(button, solidDoors ? 'left' : p.edge);
      button.classList.add('dragging');
      playTear();
    }
    const distance = p.edge === 'top' ? -dy : p.edge === 'left' ? -dx : dx;
    const length = p.edge === 'top' ? button.clientHeight : button.clientWidth;
    p.fraction = Math.max(0, Math.min(1, distance / Math.max(1, length)));
    foldTo(button, solidDoors ? 'left' : p.edge, 150 * p.fraction);
  }
  function pointerUp(e, day) {
    const p = pointer.current;
    if (!p || p.id !== e.pointerId || p.day !== day) return;
    const button = e.currentTarget;
    pointer.current = null;
    button.classList.remove('dragging');
    if (p.edge && p.fraction >= .1) activate(day, button, p.fraction, solidDoors ? 'left' : p.edge);else if (!p.edge && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 10) activate(day, button);else button.style.removeProperty('--angle');
  }
  const [width, height] = size;
  const bw = Math.min(width, height * .745),
    u = bw / 940,
    H = height / u;
  const compact = height < 600;
  const top = Math.min(H * .133, 231),
    bottom = H - (compact ? 44 : 46) / u;
  const houseHeight = bottom - top,
    wallTop = top + houseHeight * 0.237;
  const rowH = (bottom - wallTop - 20) / 4;
  const wallInset = Math.max(66, 26 / u),
    colW = (940 - wallInset * 2) / 3;
  const digitHeight = Math.min(54, (rowH - 13) * .30) * u;
  function rect(x, y, w, h) {
    return {
      left: x * u,
      top: y * u,
      width: w * u,
      height: h * u
    };
  }
  const src = id => files[id];
  function layer(id, x, y, w, h, extra = {}, name = '') {
    return <img alt="" aria-hidden="true" draggable="false" className={'layer ' + name} data-layer={id} src={src(id)} style={{
      ...rect(x, y, w, h),
      ...extra
    }} />;
  }
  const peak = 470,
    starW = Math.min(156, top * .68),
    starH = starW * .92,
    starX = peak - starW * .5;
  const charmScale = Math.min(1, top / 205),
    cottageW = 99 * charmScale;
  const tagDrop = starW * .16;
  const joinY = top + 24;
  const linkH = starW * .295,
    linkW = linkH * .41,
    eyeletR = 12;
  const linkTop = joinY - linkH * .78,
    linkX = peak - linkW * .85;
  const mountX = linkX + .48 * linkW,
    mountY = linkTop + .17 * linkH;
  const claspH = starW * .46,
    claspW = claspH * 674 / 2125;
  // Work back from the fixed eyelet so the shorter clasp still crosses the star wire.
  const starY = mountY - claspH * (.925 - .15) - starH * .787;
  // The cottage cord loops around the upper-left diagonal of the silver star.
  const leftX = starX + starW * .149,
    cottagePinY = starY + starH * .52;
  const rightX = starX + starW * .79,
    pivotY = starY + starH * .94;
  const claspBox = [mountX - claspW * .52, mountY - claspH * .925, claspW, claspH];
  const linkBox = [linkX, linkTop, linkW, linkH],
    eyeletBox = [peak - eyeletR, joinY - eyeletR, eyeletR * 2, eyeletR * 2];
  const hole = 'radial-gradient(circle at 50% ' + (joinY - top) * u + 'px, transparent ' + eyeletR * .64 * u + 'px, #000 ' + eyeletR * .71 * u + 'px)';
  const titleH = Math.min((wallTop - top) * .74, 620 * 355 / 880),
    titleW = titleH * 880 / 355;
  // Keep the approved drawing scale when using its wider, taller two-word layout.
  const roofTitleWidth = files.title === FILES.title ? titleW * 910 / 880 : titleW;
  const roofTitleHeight = files.title === FILES.title ? titleH * 393 / 355 : titleH;
  const cottageDrop = Math.max(starW * .045, Math.min(starW * .20, wallTop - titleH - cottagePinY - cottageW * 1.29 - 4 / u));
  const spaceAboveTitle = wallTop - titleH - (pivotY - 4) - tagDrop - 2 / u;
  const tagW = Math.max(1, Math.min(83 * charmScale, spaceAboveTitle / 1.47));
  function cord(id, x1, y1, x2, y2, w) {
    const len = Math.hypot(x2 - x1, y2 - y1),
      angle = -Math.atan2(x2 - x1, y2 - y1) * 180 / Math.PI;
    return layer(id, x1 - w / 2, y1, w, len, {
      transformOrigin: '50% 0%',
      transform: 'rotate(' + angle + 'deg)'
    });
  }
  function pendant(charm, thread, pivot, pinTop, drop, w, offset, phase) {
    const isTree = charm === 'tag',
      h = w * (isTree ? 200 / 156 : 1.18);
    // The felt cutout is photographed at a slant. Its stitched tip is at (107,7)
    // and the middle of its trunk is at (76,189) on the 156 × 200 artwork.
    const pinX = isTree ? 107 / 156 : .5,
      pinY = isTree ? 7 / 200 : .07;
    const tilt = isTree ? Math.atan2(76 - 107, 189 - 7) * 180 / Math.PI : 5;
    const ringW = w * .17,
      ringH = ringW * 1.48,
      eyeY = drop + h * pinY;
    const pose = {
      transform: 'rotate(' + tilt + 'deg)',
      transformOrigin: pinX * 100 + '% ' + pinY * 100 + '%'
    };
    return <div className="pendant" data-pendant={charm} style={{
      left: pivot * u,
      top: pinTop * u,
      '--lo': isTree ? '-7deg' : '-5deg',
      '--hi': isTree ? '4deg' : '7deg',
      '--period': isTree ? '1.93s' : '1.68s',
      '--phase': phase
    }}>
   {!isTree && cord(thread, 0, 0, offset, drop + h * pinY + 2, 15)}
   {isTree && layer('charm-ring', offset - ringW * .5, eyeY - ringH * .83, ringW, ringH)}
   {isTree ? <span className="layer felt-tree" data-layer={charm} style={{
        ...rect(offset - w * pinX, drop, w, h),
        ...pose
      }}><img src={src(charm)} alt="" />{TREE_DOTS.map(([x, y], i) => <i key={i} style={{
          left: x + '%',
          top: y + '%'
        }} />)}</span> : layer(charm, offset - w * pinX, drop, w, h, pose)}
   {isTree && layer('charm-ring', offset - ringW * .5, eyeY - ringH * .83, ringW, ringH, {
        clipPath: 'polygon(48% 0,100% 0,100% 100%,48% 100%)'
      })}
   {isTree && cord(thread, 0, 0, offset, eyeY - ringH * .68, 9)}
  </div>;
  }
  function drawDay(day) {
    const i = day - 1,
      slot = 'balloon-' + day,
      opened = day <= total,
      isOpen = opening === day,
      current = day === total + 1 && day <= available;
    const lift = !solidDoors && (current || isOpen);
    const [wide, tall] = WINDOWS[i];
    const fullWidth = colW * wide;
    const widthLimit = day === 4 || day === 6 ? rowH * .89 : day === 8 ? rowH * tall : fullWidth;
    const w = Math.min(fullWidth, widthLimit);
    const heightLimit = day === 1 ? w * .76 : day === 5 ? Math.min(w * .82, rowH * .91) : day === 7 ? w * .85 : day === 8 ? w : day === 9 ? w * .75 : colW * 1.28;
    const h = Math.min(rowH * tall, heightLimit);
    const x = wallInset + colW * (i % 3 + .5),
      y = wallTop + 10 + rowH * (Math.floor(i / 3) + .5);
    // All digit sprites are trimmed to their ink. Each row shares one ink baseline.
    const inkOffset = i >= 3 && i <= 5 ? -digitHeight / u * .025 : rowH * .018;
    const panelOffset = day === 7 ? rowH * .029 : 0;
    const numberLeft = day === 4 ? w * u * .499 - digitHeight * .069 : '50%';
    const numberBottom = h * u * .5 + digitHeight * .5 + (inkOffset - panelOffset) * u;
    const box = rect(x - w / 2, y - h / 2 + panelOffset, w, h);
    const artMask = {
      maskImage: 'url(' + src(slot) + ')',
      WebkitMaskImage: 'url(' + src(slot) + ')',
      maskSize: '100% 100%',
      WebkitMaskSize: '100% 100%'
    };
    const poster = src(gifts[i]);
    const hasGift = Boolean(gifts[i]);
    const ornament = src('ornament-' + day);
    const print = solidDoors ? <SolidDoor day={day} mask={artMask} grain={src('window-paper')} /> : <><img className="frame" alt="" src={src(slot)} />{ornament && <img className="frame printed-ornament" alt="" src={ornament} />}</>;
    return <React.Fragment key={day}><button type="button" data-day={day} data-hinge={solidDoors ? 'left' : day === 7 ? 'top' : i % 3 === 0 ? 'right' : 'left'} data-kind={opened ? 'card' : 'window'} data-current={current || undefined} aria-label={opened ? "靴下を見る：" + day + ' · ' + config.images.find(row => row.id === gifts[i])?.label : "窓を開く：" + day} aria-disabled={!opened && !current} tabIndex={review || !opened && !current ? -1 : 0} className={'day' + (solidDoors ? ' has-solid-door' : '') + (isOpen ? ' tearing' : '')} style={{
        ...box,
        '--window-shape': SHAPES[slot],
        '--jamb-x': solidDoors ? doorProfiles[slot].jambX + '%' : undefined,
        clipPath: opened ? undefined : SHAPES[slot],
        zIndex: isOpen ? 3 : 1
      }} onPointerDown={e => pointerDown(e, day)} onPointerMove={e => pointerMove(e, day)} onPointerUp={e => pointerUp(e, day)} onPointerCancel={cancelPull} onLostPointerCapture={cancelPull} onClick={e => {
        if (e.detail === 0) activate(day, e.currentTarget);
      }}>
    {(opened || current) && <span className={(opened ? 'card' : 'peek') + (hasGift ? ' gift-lining' : '')} data-lining="cream" aria-hidden="true" style={{
          ...artMask,
          '--window-paper': 'url(' + src('window-paper') + ')'
        }}>
     <img className="gift-cutout socks" data-gift={gifts[i]} style={{
            visibility: review === day ? 'hidden' : undefined
          }} src={poster} alt="" />
     {(!opened || isOpen) && <svg className="cut-depth"><g filter="url(#wish-cut-depth)"><image width="100%" height="100%" preserveAspectRatio="none" href={src(slot)} /></g></svg>}
     <img className="photo-frost" data-snow-for={day} alt="" src={src('snow-' + day)} />
    </span>}
    {current && <span className="paper-seat" style={artMask} aria-hidden="true" />}
    {solidDoors && (current || isOpen) && <span className="door-jamb" aria-hidden="true">{print}</span>}
    {(!opened || isOpen) && <span className="flap">
     <span className={lift ? 'face lifting-face' : 'face'}>
      {print}
      {lift && <span className="paper-bend" aria-hidden="true">{print}<span className="paper-tip">{print}</span></span>}
      <img className="number-art" alt="" src={src('number-' + day)} style={{
              left: numberLeft,
              top: numberBottom,
              height: digitHeight,
              width: 'auto'
            }} />
     </span>
     <span className="flap-back" aria-hidden="true"><span className="back-cut" style={artMask}><span className="paper-stock" /></span></span>
    </span>}
  </button>
   <img className="window-snow" data-powder-for={day} aria-hidden="true" alt="" draggable="false" src={src('powder-' + day)} style={{
        ...box,
        top: box.top - box.height * SNOW_PADS[i],
        height: box.height * (1 + 2 * SNOW_PADS[i])
      }} /></React.Fragment>;
  }
  const hasArt = Boolean(config);
  return <main className={'cw' + (complete ? ' complete' : '')} data-ready={hasArt && !issue} data-count={total} aria-label="クリスマスの願い アドベントカレンダー" onPointerDownCapture={requestMusic} onPointerUpCapture={requestMusic} onKeyDownCapture={requestMusic}><style>{css}</style>
  {needsEntryTap && <div className="entry-prompt"><button type="button" onClick={() => {
        setNeedsEntryTap(false);
        requestMusic();
      }}>タップでスタート</button></div>}
  {hasArt && <><img className="landscape" alt="" src={src('sky')} /><Weather src={src} /></>}
  <div className="board-space" ref={space}><div className="board" data-collection={complete ? 'complete' : undefined} style={{
        width: bw,
        height
      }} aria-hidden={review ? true : undefined}>
   {hasArt && <>
    <div className="roof-sky" aria-hidden="true" style={{
            height: top * u,
            containerType: 'size'
          }}>{[0, 1].map(i => <span className="bubble-lane" key={i}><img className="bubble" src={src('bubble')} alt="" /></span>)}</div>
    <div className="metal">{layer('jump-link', ...linkBox)}</div>
    <div className="paper">{layer('house', 8, top, 924, houseHeight, {
              maskImage: hole,
              WebkitMaskImage: hole
            }, 'house-base')}
     <HouseDots box={rect(8, top, 924, houseHeight)} height={houseHeight * 900 / 924} />
     {<svg className="layer" data-layer="title" viewBox="0 0 500 210" style={rect(peak - roofTitleWidth / 2, wallTop - roofTitleHeight, roofTitleWidth, roofTitleHeight)}><g fill="#c4382d" stroke="white" strokeWidth="9" paintOrder="stroke" style={{
                fontFamily: "system-ui,sans-serif",
                fontWeight: 900,
                fontSize: 62
              }} textAnchor="middle"><text x="250" y="102">クリスマス</text><text x="250" y="176">の願い</text></g></svg>}
    </div>
    <div className="metal">
     {layer('eyelet', ...eyeletBox)}
     {layer('clasp', ...claspBox)}
     {layer('star-ring', starX, starY, starW, starH)}
     {layer('clasp', ...claspBox, {
              clipPath: 'polygon(0 0,47% 0,47% 23%,0 25%)'
            })}
     {layer('jump-link', ...linkBox, {
              clipPath: 'polygon(48% 0,100% 0,100% 90%,48% 90%,48% 22%,20% 15%,20% 0)'
            })}
     {layer('eyelet', ...eyeletBox, {
              clipPath: 'inset(71% 0 0 0)'
            })}
    </div>
    <div className="hardware">
     {pendant('cottage', 'cord', leftX, cottagePinY, cottageDrop, cottageW, -starW * .065, '-.65s')}
     {pendant('tag', 'cord-tag', rightX, pivotY - 4, tagDrop, tagW, 0, '-1.4s')}
    </div>
    <svg width="0" height="0" aria-hidden="true" style={{
            position: 'absolute'
          }}><defs>
     <filter id="wish-cut-depth" colorInterpolationFilters="sRGB">
      <feOffset in="SourceAlpha" dx="1.1" dy="1.7" result="offset" />
      <feGaussianBlur in="offset" stdDeviation=".85" result="soft" />
      <feComposite in="SourceAlpha" in2="soft" operator="out" result="inner" />
      <feFlood floodColor="#382831" floodOpacity=".38" /><feComposite in2="inner" operator="in" result="shade" />
      <feOffset in="SourceAlpha" dx="-.25" dy="-.5" result="litOffset" />
      <feComposite in="SourceAlpha" in2="litOffset" operator="out" result="litEdge" />
      <feFlood floodColor="#fff6f7" floodOpacity=".65" /><feComposite in2="litEdge" operator="in" />
      <feMerge><feMergeNode in="shade" /><feMergeNode /></feMerge>
     </filter>
    </defs></svg>
    {DAYS.map(drawDay)}
    {complete && !review && calendar.mode === 'preview' && <button type="button" className="replay" aria-label="もう一度開ける" title="もう一度開ける" onClick={replay} style={{
            left: bw - 42,
            top: 57
          }}><Icon name="replay" /></button>}
   </>}
  </div></div>
  <span className="sr" aria-live="polite">{total}足ゲット（全12足）</span>
  {notice && !review && <div className="toast" role="status">{notice}</div>}
  {(!hasArt || issue) && <div className="load" role="status">{issue || "カレンダーを開いています…"}{issue && <button onClick={() => {
        setIssue('');
        setAttempt(n => n + 1);
      }}>再試行</button>}</div>}
  {review > 0 && <CardViewer autoReturn={autoReturn} giftId={gifts[review - 1]} giftLabel={config.images.find(row => row.id === gifts[review - 1])?.label} id={review} total={total} src={src} close={close} turn={turn} sceneRef={space} />}
 </main>;
}
document.documentElement.lang = 'ja';
document.title = "クリスマスの願い";
const pageIcon = document.createElement('link');
pageIcon.rel = 'icon';
pageIcon.href = FILES.snow;
document.head.appendChild(pageIcon);
createRoot(document.getElementById('root')).render(<Scene />);

// Bundled Japanese glyph fallback is part of editable game source.
{
  const css = document.createElement("style");
  css.textContent = "@font-face{font-family:FloraJP;src:url(\"./assets/flora-jp.woff\");font-weight:100 900;font-display:swap;unicode-range:U+3000-9FFF,U+F900-FAFF,U+FF00-FFEF}body,button,input,textarea,select,h1,h2,h3{font-family:FloraJP,system-ui,sans-serif}html[lang=ja]{line-break:strict}";
  document.head.appendChild(css);
}
document.documentElement.lang = "ja";
