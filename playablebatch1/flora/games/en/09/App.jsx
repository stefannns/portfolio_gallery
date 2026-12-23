import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
const VARIANT = 'sketch';
const DEFAULT_CONFIG = {
  "config_version": "2.0",
  "playable": {
    "runtime_target": "h5",
    "h5_playstyle_type": "general_game",
    "content_locale": "en",
    "min_capability_level": 1,
    "full_capability_level": 1
  },
  "tweaks": [{
    "id": "D_LEMON_AMOUNT1",
    "kind": "number",
    "label": "Lemon / Lemon juice",
    "value": 30,
    "default": 30,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_LEMON_AMOUNT2",
    "kind": "number",
    "label": "Lemon / 1:1 sugar syrup",
    "value": 20,
    "default": 20,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_LEMON_AMOUNT3",
    "kind": "number",
    "label": "Lemon / Sparkling water",
    "value": 180,
    "default": 180,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_LEMON_AMOUNT4",
    "kind": "number",
    "label": "Lemon / Ice cubes",
    "value": 80,
    "default": 80,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_BERRY_AMOUNT1",
    "kind": "number",
    "label": "Berry / Berry tea",
    "value": 180,
    "default": 180,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_BERRY_AMOUNT2",
    "kind": "number",
    "label": "Berry / Blackberry syrup",
    "value": 15,
    "default": 15,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_BERRY_AMOUNT3",
    "kind": "number",
    "label": "Berry / Lemon juice",
    "value": 10,
    "default": 10,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_BERRY_AMOUNT4",
    "kind": "number",
    "label": "Berry / Ice cubes",
    "value": 80,
    "default": 80,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_PEACH_AMOUNT1",
    "kind": "number",
    "label": "Peach / Peach puree",
    "value": 60,
    "default": 60,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_PEACH_AMOUNT2",
    "kind": "number",
    "label": "Peach / Lemon juice",
    "value": 10,
    "default": 10,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_PEACH_AMOUNT3",
    "kind": "number",
    "label": "Peach / 1:1 sugar syrup",
    "value": 10,
    "default": 10,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_PEACH_AMOUNT4",
    "kind": "number",
    "label": "Peach / Sparkling water",
    "value": 150,
    "default": 150,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_PEACH_AMOUNT5",
    "kind": "number",
    "label": "Peach / Ice cubes",
    "value": 80,
    "default": 80,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_MINT_AMOUNT1",
    "kind": "number",
    "label": "Mint / Mint leaves",
    "value": 8,
    "default": 8,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_MINT_AMOUNT2",
    "kind": "number",
    "label": "Mint / Lime juice",
    "value": 25,
    "default": 25,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_MINT_AMOUNT3",
    "kind": "number",
    "label": "Mint / 1:1 sugar syrup",
    "value": 20,
    "default": 20,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_MINT_AMOUNT4",
    "kind": "number",
    "label": "Mint / Sparkling water",
    "value": 150,
    "default": 150,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_MINT_AMOUNT5",
    "kind": "number",
    "label": "Mint / Ice cubes",
    "value": 80,
    "default": 80,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_BUTTERFLY_AMOUNT1",
    "kind": "number",
    "label": "Butterfly / Butterfly pea tea",
    "value": 100,
    "default": 100,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_BUTTERFLY_AMOUNT2",
    "kind": "number",
    "label": "Butterfly / Lemon juice",
    "value": 20,
    "default": 20,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_BUTTERFLY_AMOUNT3",
    "kind": "number",
    "label": "Butterfly / 1:1 sugar syrup",
    "value": 20,
    "default": 20,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_BUTTERFLY_AMOUNT4",
    "kind": "number",
    "label": "Butterfly / Sparkling water",
    "value": 100,
    "default": 100,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_BUTTERFLY_AMOUNT5",
    "kind": "number",
    "label": "Butterfly / Ice cubes",
    "value": 80,
    "default": 80,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_STRAWBERRY_AMOUNT1",
    "kind": "number",
    "label": "Strawberry / Strawberry puree",
    "value": 60,
    "default": 60,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_STRAWBERRY_AMOUNT2",
    "kind": "number",
    "label": "Strawberry / Barista oat milk",
    "value": 180,
    "default": 180,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_STRAWBERRY_AMOUNT3",
    "kind": "number",
    "label": "Strawberry / Vanilla syrup",
    "value": 10,
    "default": 10,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_STRAWBERRY_AMOUNT4",
    "kind": "number",
    "label": "Strawberry / Ice cubes",
    "value": 60,
    "default": 60,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_MANGO_AMOUNT1",
    "kind": "number",
    "label": "Mango / Mango puree",
    "value": 60,
    "default": 60,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_MANGO_AMOUNT2",
    "kind": "number",
    "label": "Mango / Orange juice",
    "value": 150,
    "default": 150,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_MANGO_AMOUNT3",
    "kind": "number",
    "label": "Mango / Grenadine syrup",
    "value": 10,
    "default": 10,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_MANGO_AMOUNT4",
    "kind": "number",
    "label": "Mango / Ice cubes",
    "value": 80,
    "default": 80,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_COCONUT_AMOUNT1",
    "kind": "number",
    "label": "Coconut / Matcha powder",
    "value": 2,
    "default": 2,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_COCONUT_AMOUNT2",
    "kind": "number",
    "label": "Coconut / Warm water",
    "value": 60,
    "default": 60,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_COCONUT_AMOUNT3",
    "kind": "number",
    "label": "Coconut / Coconut drink",
    "value": 150,
    "default": 150,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_COCONUT_AMOUNT4",
    "kind": "number",
    "label": "Coconut / 1:1 sugar syrup",
    "value": 10,
    "default": 10,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "D_COCONUT_AMOUNT5",
    "kind": "number",
    "label": "Coconut / Ice cubes",
    "value": 80,
    "default": 80,
    "min": 1,
    "max": 500,
    "step": 1
  }, {
    "id": "PREPARE_MS",
    "kind": "number",
    "label": "Preparation animation duration (ms)",
    "value": 1600,
    "default": 1600,
    "min": 800,
    "max": 4000,
    "step": 100
  }],
  "texts": [{
    "id": "TITLE",
    "label": "Title",
    "value": "Your Mocktail",
    "default": "Your Mocktail",
    "max_length": 80
  }, {
    "id": "SUBTITLE",
    "label": "Subtitle",
    "value": "Take the quiz to find your perfect drink!",
    "default": "Take the quiz to find your perfect drink!",
    "max_length": 82
  }, {
    "id": "BTN_START",
    "label": "Button Start",
    "value": "Find My Drink",
    "default": "Find My Drink",
    "max_length": 80
  }, {
    "id": "BTN_REPLAY",
    "label": "Button Replay",
    "value": "Play Again",
    "default": "Play Again",
    "max_length": 80
  }, {
    "id": "BTN_SAVE",
    "label": "Button Save",
    "value": "Save Recipe",
    "default": "Save Recipe",
    "max_length": 80
  }, {
    "id": "RES_TITLE",
    "label": "Result heading",
    "value": "Your signature recipe!",
    "default": "Your signature recipe!",
    "max_length": 80
  }, {
    "id": "Q1_TEXT",
    "label": "Question 1",
    "value": "What flavor suits a sunny day?",
    "default": "What flavor suits a sunny day?",
    "max_length": 80
  }, {
    "id": "Q1_O1",
    "label": "Question 1 option 1",
    "value": "Sweet and fruity",
    "default": "Sweet and fruity",
    "max_length": 80
  }, {
    "id": "Q1_O2",
    "label": "Question 1 option 2",
    "value": "Sharp and tangy",
    "default": "Sharp and tangy",
    "max_length": 80
  }, {
    "id": "Q1_O3",
    "label": "Question 1 option 3",
    "value": "Cool and refreshing",
    "default": "Cool and refreshing",
    "max_length": 80
  }, {
    "id": "Q1_O4",
    "label": "Question 1 option 4",
    "value": "Smooth and juicy",
    "default": "Smooth and juicy",
    "max_length": 80
  }, {
    "id": "Q2_TEXT",
    "label": "Question 2",
    "value": "How are you feeling today?",
    "default": "How are you feeling today?",
    "max_length": 80
  }, {
    "id": "Q2_O1",
    "label": "Question 2 option 1",
    "value": "Full of energy!",
    "default": "Full of energy!",
    "max_length": 80
  }, {
    "id": "Q2_O2",
    "label": "Question 2 option 2",
    "value": "Super relaxed",
    "default": "Super relaxed",
    "max_length": 80
  }, {
    "id": "Q2_O3",
    "label": "Question 2 option 3",
    "value": "Ready to chat",
    "default": "Ready to chat",
    "max_length": 80
  }, {
    "id": "Q2_O4",
    "label": "Question 2 option 4",
    "value": "Inspired and creative",
    "default": "Inspired and creative",
    "max_length": 80
  }, {
    "id": "Q3_TEXT",
    "label": "Question 3",
    "value": "Your favorite season?",
    "default": "Your favorite season?",
    "max_length": 80
  }, {
    "id": "Q3_O1",
    "label": "Question 3 option 1",
    "value": "Endless summer",
    "default": "Endless summer",
    "max_length": 80
  }, {
    "id": "Q3_O2",
    "label": "Question 3 option 2",
    "value": "Spring in bloom",
    "default": "Spring in bloom",
    "max_length": 80
  }, {
    "id": "Q3_O3",
    "label": "Question 3 option 3",
    "value": "Cozy autumn",
    "default": "Cozy autumn",
    "max_length": 80
  }, {
    "id": "Q3_O4",
    "label": "Question 3 option 4",
    "value": "Crisp winter",
    "default": "Crisp winter",
    "max_length": 80
  }, {
    "id": "Q4_TEXT",
    "label": "Question 4",
    "value": "Your ideal party?",
    "default": "Your ideal party?",
    "max_length": 80
  }, {
    "id": "Q4_O1",
    "label": "Question 4 option 1",
    "value": "A lively dance party",
    "default": "A lively dance party",
    "max_length": 80
  }, {
    "id": "Q4_O2",
    "label": "Question 4 option 2",
    "value": "A quiet picnic",
    "default": "A quiet picnic",
    "max_length": 80
  }, {
    "id": "Q4_O3",
    "label": "Question 4 option 3",
    "value": "Dinner with friends",
    "default": "Dinner with friends",
    "max_length": 80
  }, {
    "id": "Q4_O4",
    "label": "Question 4 option 4",
    "value": "A beach bonfire",
    "default": "A beach bonfire",
    "max_length": 80
  }, {
    "id": "Q5_TEXT",
    "label": "Question 5",
    "value": "Choose a color:",
    "default": "Choose a color:",
    "max_length": 80
  }, {
    "id": "Q5_O1",
    "label": "Question 5 option 1",
    "value": "Bright yellow",
    "default": "Bright yellow",
    "max_length": 80
  }, {
    "id": "Q5_O2",
    "label": "Question 5 option 2",
    "value": "Ruby red",
    "default": "Ruby red",
    "max_length": 80
  }, {
    "id": "Q5_O3",
    "label": "Question 5 option 3",
    "value": "Sunset orange",
    "default": "Sunset orange",
    "max_length": 80
  }, {
    "id": "Q5_O4",
    "label": "Question 5 option 4",
    "value": "Emerald green",
    "default": "Emerald green",
    "max_length": 80
  }, {
    "id": "RES_ING",
    "label": "Ingredients heading",
    "value": "Ingredients",
    "default": "Ingredients",
    "max_length": 80
  }, {
    "id": "BANNER",
    "label": "Banner",
    "value": "Find your signature drink",
    "default": "Find your signature drink",
    "max_length": 80
  }, {
    "id": "MUTE",
    "label": "Mute",
    "value": "Mute sound",
    "default": "Mute sound",
    "max_length": 80
  }, {
    "id": "UNMUTE",
    "label": "Unmute",
    "value": "Enable sound",
    "default": "Enable sound",
    "max_length": 80
  }, {
    "id": "PREPARING",
    "label": "Preparing",
    "value": "Preparing your drink",
    "default": "Preparing your drink",
    "max_length": 80
  }, {
    "id": "RETRY",
    "label": "Retry",
    "value": "Try Again",
    "default": "Try Again",
    "max_length": 80
  }, {
    "id": "LOADING",
    "label": "Loading",
    "value": "Opening the cart…",
    "default": "Opening the cart…",
    "max_length": 80
  }, {
    "id": "ASSET_ERROR",
    "label": "Asset Error",
    "value": "The drinks couldn’t load. Please try again.",
    "default": "The drinks couldn’t load. Please try again.",
    "max_length": 86
  }, {
    "id": "CONFIG_WARNING",
    "label": "Config Warning",
    "value": "Using the original recipe settings.",
    "default": "Using the original recipe settings.",
    "max_length": 80
  }, {
    "id": "SAVING",
    "label": "Saving",
    "value": "Saving…",
    "default": "Saving…",
    "max_length": 80
  }, {
    "id": "SAVED",
    "label": "Saved",
    "value": "Saved to your album",
    "default": "Saved to your album",
    "max_length": 80
  }, {
    "id": "SAVE_FAILED",
    "label": "Save Failed",
    "value": "Couldn’t save. Please try again.",
    "default": "Couldn’t save. Please try again.",
    "max_length": 80
  }, {
    "id": "SAVE_UNAVAILABLE",
    "label": "Save Unavailable",
    "value": "Open in the app to save.",
    "default": "Open in the app to save.",
    "max_length": 132
  }, {
    "id": "PREVIEW_CARD",
    "label": "Preview Card",
    "value": "View Card",
    "default": "View Card",
    "max_length": 80
  }, {
    "id": "CLOSE",
    "label": "Close",
    "value": "Close",
    "default": "Close",
    "max_length": 80
  }, {
    "id": "CARD_TOO_LONG",
    "label": "Card Too Long",
    "value": "This recipe text is too long for the card. Shorten it and try again.",
    "default": "This recipe text is too long for the card. Shorten it and try again.",
    "max_length": 136
  }, {
    "id": "D_LEMON_NAME",
    "label": "Lemon name",
    "value": "Sparkling Lemonade",
    "default": "Sparkling Lemonade",
    "max_length": 80
  }, {
    "id": "D_LEMON_DESC",
    "label": "Lemon description",
    "value": "Bright citrus, light sweetness and lively bubbles.",
    "default": "Bright citrus, light sweetness and lively bubbles.",
    "max_length": 100
  }, {
    "id": "D_LEMON_I1",
    "label": "Lemon ingredient 1",
    "value": "Lemon juice",
    "default": "Lemon juice",
    "max_length": 80
  }, {
    "id": "D_LEMON_UNIT1",
    "label": "Lemon unit 1",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_LEMON_I2",
    "label": "Lemon ingredient 2",
    "value": "1:1 sugar syrup",
    "default": "1:1 sugar syrup",
    "max_length": 80
  }, {
    "id": "D_LEMON_UNIT2",
    "label": "Lemon unit 2",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_LEMON_I3",
    "label": "Lemon ingredient 3",
    "value": "Sparkling water",
    "default": "Sparkling water",
    "max_length": 80
  }, {
    "id": "D_LEMON_UNIT3",
    "label": "Lemon unit 3",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_LEMON_I4",
    "label": "Lemon ingredient 4",
    "value": "Ice cubes",
    "default": "Ice cubes",
    "max_length": 80
  }, {
    "id": "D_LEMON_UNIT4",
    "label": "Lemon unit 4",
    "value": "g",
    "default": "g",
    "max_length": 80
  }, {
    "id": "D_BERRY_NAME",
    "label": "Berry name",
    "value": "Berry Iced Tea",
    "default": "Berry Iced Tea",
    "max_length": 80
  }, {
    "id": "D_BERRY_DESC",
    "label": "Berry description",
    "value": "Juicy berries with a gentle lemon finish.",
    "default": "Juicy berries with a gentle lemon finish.",
    "max_length": 82
  }, {
    "id": "D_BERRY_I1",
    "label": "Berry ingredient 1",
    "value": "Berry tea",
    "default": "Berry tea",
    "max_length": 80
  }, {
    "id": "D_BERRY_UNIT1",
    "label": "Berry unit 1",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_BERRY_I2",
    "label": "Berry ingredient 2",
    "value": "Blackberry syrup",
    "default": "Blackberry syrup",
    "max_length": 80
  }, {
    "id": "D_BERRY_UNIT2",
    "label": "Berry unit 2",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_BERRY_I3",
    "label": "Berry ingredient 3",
    "value": "Lemon juice",
    "default": "Lemon juice",
    "max_length": 80
  }, {
    "id": "D_BERRY_UNIT3",
    "label": "Berry unit 3",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_BERRY_I4",
    "label": "Berry ingredient 4",
    "value": "Ice cubes",
    "default": "Ice cubes",
    "max_length": 80
  }, {
    "id": "D_BERRY_UNIT4",
    "label": "Berry unit 4",
    "value": "g",
    "default": "g",
    "max_length": 80
  }, {
    "id": "D_PEACH_NAME",
    "label": "Peach name",
    "value": "Peach Soda",
    "default": "Peach Soda",
    "max_length": 80
  }, {
    "id": "D_PEACH_DESC",
    "label": "Peach description",
    "value": "Soft peach, fresh lemon and a crisp fizz.",
    "default": "Soft peach, fresh lemon and a crisp fizz.",
    "max_length": 82
  }, {
    "id": "D_PEACH_I1",
    "label": "Peach ingredient 1",
    "value": "Peach puree",
    "default": "Peach puree",
    "max_length": 80
  }, {
    "id": "D_PEACH_UNIT1",
    "label": "Peach unit 1",
    "value": "g",
    "default": "g",
    "max_length": 80
  }, {
    "id": "D_PEACH_I2",
    "label": "Peach ingredient 2",
    "value": "Lemon juice",
    "default": "Lemon juice",
    "max_length": 80
  }, {
    "id": "D_PEACH_UNIT2",
    "label": "Peach unit 2",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_PEACH_I3",
    "label": "Peach ingredient 3",
    "value": "1:1 sugar syrup",
    "default": "1:1 sugar syrup",
    "max_length": 80
  }, {
    "id": "D_PEACH_UNIT3",
    "label": "Peach unit 3",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_PEACH_I4",
    "label": "Peach ingredient 4",
    "value": "Sparkling water",
    "default": "Sparkling water",
    "max_length": 80
  }, {
    "id": "D_PEACH_UNIT4",
    "label": "Peach unit 4",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_PEACH_I5",
    "label": "Peach ingredient 5",
    "value": "Ice cubes",
    "default": "Ice cubes",
    "max_length": 80
  }, {
    "id": "D_PEACH_UNIT5",
    "label": "Peach unit 5",
    "value": "g",
    "default": "g",
    "max_length": 80
  }, {
    "id": "D_MINT_NAME",
    "label": "Mint name",
    "value": "Mint Mocktail",
    "default": "Mint Mocktail",
    "max_length": 80
  }, {
    "id": "D_MINT_DESC",
    "label": "Mint description",
    "value": "Cool mint, bright lime and a clean sparkle.",
    "default": "Cool mint, bright lime and a clean sparkle.",
    "max_length": 86
  }, {
    "id": "D_MINT_I1",
    "label": "Mint ingredient 1",
    "value": "Mint leaves",
    "default": "Mint leaves",
    "max_length": 80
  }, {
    "id": "D_MINT_UNIT1",
    "label": "Mint unit 1",
    "value": "leaves",
    "default": "leaves",
    "max_length": 80
  }, {
    "id": "D_MINT_I2",
    "label": "Mint ingredient 2",
    "value": "Lime juice",
    "default": "Lime juice",
    "max_length": 80
  }, {
    "id": "D_MINT_UNIT2",
    "label": "Mint unit 2",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_MINT_I3",
    "label": "Mint ingredient 3",
    "value": "1:1 sugar syrup",
    "default": "1:1 sugar syrup",
    "max_length": 80
  }, {
    "id": "D_MINT_UNIT3",
    "label": "Mint unit 3",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_MINT_I4",
    "label": "Mint ingredient 4",
    "value": "Sparkling water",
    "default": "Sparkling water",
    "max_length": 80
  }, {
    "id": "D_MINT_UNIT4",
    "label": "Mint unit 4",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_MINT_I5",
    "label": "Mint ingredient 5",
    "value": "Ice cubes",
    "default": "Ice cubes",
    "max_length": 80
  }, {
    "id": "D_MINT_UNIT5",
    "label": "Mint unit 5",
    "value": "g",
    "default": "g",
    "max_length": 80
  }, {
    "id": "D_BUTTERFLY_NAME",
    "label": "Butterfly name",
    "value": "Butterfly Fizz",
    "default": "Butterfly Fizz",
    "max_length": 80
  }, {
    "id": "D_BUTTERFLY_DESC",
    "label": "Butterfly description",
    "value": "Delicate floral tea with a sparkling lemon lift.",
    "default": "Delicate floral tea with a sparkling lemon lift.",
    "max_length": 96
  }, {
    "id": "D_BUTTERFLY_I1",
    "label": "Butterfly ingredient 1",
    "value": "Butterfly pea tea",
    "default": "Butterfly pea tea",
    "max_length": 80
  }, {
    "id": "D_BUTTERFLY_UNIT1",
    "label": "Butterfly unit 1",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_BUTTERFLY_I2",
    "label": "Butterfly ingredient 2",
    "value": "Lemon juice",
    "default": "Lemon juice",
    "max_length": 80
  }, {
    "id": "D_BUTTERFLY_UNIT2",
    "label": "Butterfly unit 2",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_BUTTERFLY_I3",
    "label": "Butterfly ingredient 3",
    "value": "1:1 sugar syrup",
    "default": "1:1 sugar syrup",
    "max_length": 80
  }, {
    "id": "D_BUTTERFLY_UNIT3",
    "label": "Butterfly unit 3",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_BUTTERFLY_I4",
    "label": "Butterfly ingredient 4",
    "value": "Sparkling water",
    "default": "Sparkling water",
    "max_length": 80
  }, {
    "id": "D_BUTTERFLY_UNIT4",
    "label": "Butterfly unit 4",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_BUTTERFLY_I5",
    "label": "Butterfly ingredient 5",
    "value": "Ice cubes",
    "default": "Ice cubes",
    "max_length": 80
  }, {
    "id": "D_BUTTERFLY_UNIT5",
    "label": "Butterfly unit 5",
    "value": "g",
    "default": "g",
    "max_length": 80
  }, {
    "id": "D_STRAWBERRY_NAME",
    "label": "Strawberry name",
    "value": "Strawberry Cloud",
    "default": "Strawberry Cloud",
    "max_length": 80
  }, {
    "id": "D_STRAWBERRY_DESC",
    "label": "Strawberry description",
    "value": "Creamy strawberry with a soft vanilla finish.",
    "default": "Creamy strawberry with a soft vanilla finish.",
    "max_length": 90
  }, {
    "id": "D_STRAWBERRY_I1",
    "label": "Strawberry ingredient 1",
    "value": "Strawberry puree",
    "default": "Strawberry puree",
    "max_length": 80
  }, {
    "id": "D_STRAWBERRY_UNIT1",
    "label": "Strawberry unit 1",
    "value": "g",
    "default": "g",
    "max_length": 80
  }, {
    "id": "D_STRAWBERRY_I2",
    "label": "Strawberry ingredient 2",
    "value": "Barista oat milk",
    "default": "Barista oat milk",
    "max_length": 80
  }, {
    "id": "D_STRAWBERRY_UNIT2",
    "label": "Strawberry unit 2",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_STRAWBERRY_I3",
    "label": "Strawberry ingredient 3",
    "value": "Vanilla syrup",
    "default": "Vanilla syrup",
    "max_length": 80
  }, {
    "id": "D_STRAWBERRY_UNIT3",
    "label": "Strawberry unit 3",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_STRAWBERRY_I4",
    "label": "Strawberry ingredient 4",
    "value": "Ice cubes",
    "default": "Ice cubes",
    "max_length": 80
  }, {
    "id": "D_STRAWBERRY_UNIT4",
    "label": "Strawberry unit 4",
    "value": "g",
    "default": "g",
    "max_length": 80
  }, {
    "id": "D_MANGO_NAME",
    "label": "Mango name",
    "value": "Mango Sunrise",
    "default": "Mango Sunrise",
    "max_length": 80
  }, {
    "id": "D_MANGO_DESC",
    "label": "Mango description",
    "value": "Tropical mango, sweet orange and a tart red finish.",
    "default": "Tropical mango, sweet orange and a tart red finish.",
    "max_length": 102
  }, {
    "id": "D_MANGO_I1",
    "label": "Mango ingredient 1",
    "value": "Mango puree",
    "default": "Mango puree",
    "max_length": 80
  }, {
    "id": "D_MANGO_UNIT1",
    "label": "Mango unit 1",
    "value": "g",
    "default": "g",
    "max_length": 80
  }, {
    "id": "D_MANGO_I2",
    "label": "Mango ingredient 2",
    "value": "Orange juice",
    "default": "Orange juice",
    "max_length": 80
  }, {
    "id": "D_MANGO_UNIT2",
    "label": "Mango unit 2",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_MANGO_I3",
    "label": "Mango ingredient 3",
    "value": "Grenadine syrup",
    "default": "Grenadine syrup",
    "max_length": 80
  }, {
    "id": "D_MANGO_UNIT3",
    "label": "Mango unit 3",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_MANGO_I4",
    "label": "Mango ingredient 4",
    "value": "Ice cubes",
    "default": "Ice cubes",
    "max_length": 80
  }, {
    "id": "D_MANGO_UNIT4",
    "label": "Mango unit 4",
    "value": "g",
    "default": "g",
    "max_length": 80
  }, {
    "id": "D_COCONUT_NAME",
    "label": "Coconut name",
    "value": "Coconut Matcha",
    "default": "Coconut Matcha",
    "max_length": 80
  }, {
    "id": "D_COCONUT_DESC",
    "label": "Coconut description",
    "value": "Earthy green tea with a creamy coconut finish.",
    "default": "Earthy green tea with a creamy coconut finish.",
    "max_length": 92
  }, {
    "id": "D_COCONUT_I1",
    "label": "Coconut ingredient 1",
    "value": "Matcha powder",
    "default": "Matcha powder",
    "max_length": 80
  }, {
    "id": "D_COCONUT_UNIT1",
    "label": "Coconut unit 1",
    "value": "g",
    "default": "g",
    "max_length": 80
  }, {
    "id": "D_COCONUT_I2",
    "label": "Coconut ingredient 2",
    "value": "Warm water",
    "default": "Warm water",
    "max_length": 80
  }, {
    "id": "D_COCONUT_UNIT2",
    "label": "Coconut unit 2",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_COCONUT_I3",
    "label": "Coconut ingredient 3",
    "value": "Coconut drink",
    "default": "Coconut drink",
    "max_length": 80
  }, {
    "id": "D_COCONUT_UNIT3",
    "label": "Coconut unit 3",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_COCONUT_I4",
    "label": "Coconut ingredient 4",
    "value": "1:1 sugar syrup",
    "default": "1:1 sugar syrup",
    "max_length": 80
  }, {
    "id": "D_COCONUT_UNIT4",
    "label": "Coconut unit 4",
    "value": "ml",
    "default": "ml",
    "max_length": 80
  }, {
    "id": "D_COCONUT_I5",
    "label": "Coconut ingredient 5",
    "value": "Ice cubes",
    "default": "Ice cubes",
    "max_length": 80
  }, {
    "id": "D_COCONUT_UNIT5",
    "label": "Coconut unit 5",
    "value": "g",
    "default": "g",
    "max_length": 80
  }],
  "images": [{
    "id": "IMG_LEMON",
    "label": "Sparkling Lemonade — drink photo",
    "path": "./assets/drinks/lemon.webp",
    "replaceable": true
  }, {
    "id": "IMG_BERRY",
    "label": "Berry Iced Tea — drink photo",
    "path": "./assets/drinks/berry.webp",
    "replaceable": true
  }, {
    "id": "IMG_PEACH",
    "label": "Peach Soda — drink photo",
    "path": "./assets/drinks/peach.webp",
    "replaceable": true
  }, {
    "id": "IMG_MINT",
    "label": "Mint Mocktail — drink photo",
    "path": "./assets/drinks/mint.webp",
    "replaceable": true
  }, {
    "id": "IMG_BUTTERFLY",
    "label": "Butterfly Fizz — drink photo",
    "path": "./assets/drinks/butterfly.webp",
    "replaceable": true
  }, {
    "id": "IMG_STRAWBERRY",
    "label": "Strawberry Cloud — drink photo",
    "path": "./assets/drinks/strawberry.webp",
    "replaceable": true
  }, {
    "id": "IMG_MANGO",
    "label": "Mango Sunrise — drink photo",
    "path": "./assets/drinks/mango.webp",
    "replaceable": true
  }, {
    "id": "IMG_COCONUT",
    "label": "Coconut Matcha — drink photo",
    "path": "./assets/drinks/coconut.webp",
    "replaceable": true
  }],
  "presentation": {
    "cover": "./assets/cover.webp",
    "cover_role": "website_static_poster",
    "entry_state": "quiz"
  }
};
const RECIPE_LENGTHS = {
  "lemon": 4,
  "berry": 4,
  "peach": 5,
  "mint": 5,
  "butterfly": 5,
  "strawberry": 4,
  "mango": 4,
  "coconut": 5
};
const FAMILIES = ['lemon', 'berry', 'peach', 'mint'];
const QUESTION_TYPES = [['berry', 'lemon', 'mint', 'peach'], ['mint', 'peach', 'berry', 'lemon'], ['lemon', 'peach', 'berry', 'mint'], ['lemon', 'peach', 'berry', 'mint'], ['lemon', 'berry', 'peach', 'mint']];
const VARIANTS = {
  lemon: {
    result: 'butterfly',
    cues: ['Q2_O4', 'Q3_O2']
  },
  berry: {
    result: 'strawberry',
    cues: ['Q1_O4', 'Q2_O2', 'Q4_O2']
  },
  peach: {
    result: 'mango',
    cues: ['Q3_O1', 'Q5_O3']
  },
  mint: {
    result: 'coconut',
    cues: ['Q2_O2', 'Q3_O2', 'Q4_O2']
  }
};
const ACTIONS = {
  lemon: 0,
  berry: 0,
  peach: 0,
  mint: 1,
  butterfly: 0,
  strawberry: 3,
  mango: 0,
  coconut: 2
};
function chooseDrink(answers, variant) {
  const totals = [0, 0, 0, 0];
  answers.forEach((option, question) => {
    totals[FAMILIES.indexOf(QUESTION_TYPES[question][option])] += 1;
  });
  let winner = 0;
  totals.forEach((score, index) => {
    if (score > totals[winner]) winner = index;
  });
  const family = FAMILIES[winner];
  const rule = VARIANTS[family];
  return variant === 'sketch' && answers.some((option, question) => rule.cues.includes(`Q${question + 1}_O${option + 1}`)) ? rule.result : family;
}
function resolveConfig(raw) {
  const output = {
    texts: {},
    images: {},
    tweaks: {}
  };
  for (const group of ['texts', 'images', 'tweaks']) {
    const field = group === 'images' ? 'path' : 'value';
    const defaults = DEFAULT_CONFIG[group];
    defaults.forEach(item => {
      output[group][item.id] = item[field];
    });
    if (!Array.isArray(raw?.[group])) continue;
    raw[group].forEach(item => {
      const base = defaults.find(entry => entry.id === item?.id);
      if (!base) return;
      const value = item[field];
      if (group === 'texts' && typeof value === 'string' && value.trim()) output[group][item.id] = value;
      if (group === 'images' && typeof value === 'string' && /^\.\/assets\/[a-zA-Z0-9_./ -]+$/.test(value) && !value.includes('..')) output[group][item.id] = value;
      if (group === 'tweaks' && Number.isFinite(value)) output[group][item.id] = Math.min(base.max, Math.max(base.min, value));
    });
  }
  return output;
}
function loadImage(path) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timeout = setTimeout(() => {
      image.onload = null;
      image.onerror = null;
      reject(new Error('Image timeout'));
    }, 8000);
    image.onload = () => {
      clearTimeout(timeout);
      resolve(image);
    };
    image.onerror = () => {
      clearTimeout(timeout);
      reject(new Error('Image unavailable'));
    };
    image.src = path;
  });
}
function linesFor(ctx, value, width) {
  const lines = [];
  let line = '';
  for (const word of String(value).split(/\s+/)) {
    if (ctx.measureText(line ? `${line} ${word}` : word).width <= width) {
      line = line ? `${line} ${word}` : word;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const character of word) {
      if (line && ctx.measureText(line + character).width > width) {
        lines.push(line);
        line = '';
      }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}
function drinkData(config, id) {
  const prefix = `D_${id.toUpperCase()}`;
  return {
    id,
    name: config.texts[`${prefix}_NAME`],
    description: config.texts[`${prefix}_DESC`],
    rows: Array.from({
      length: RECIPE_LENGTHS[id]
    }, (_, i) => ({
      name: config.texts[`${prefix}_I${i + 1}`],
      amount: config.tweaks[`${prefix}_AMOUNT${i + 1}`],
      unit: config.texts[`${prefix}_UNIT${i + 1}`]
    }))
  };
}
// The static poster is packaged for the website only; the game never displays it.
const EXTRA_ASSET_REFS = ['./assets/cover.webp', './assets/drinks/lemon.webp', './assets/drinks/berry.webp', './assets/drinks/peach.webp', './assets/drinks/mint.webp', './assets/drinks/butterfly.webp', './assets/drinks/strawberry.webp', './assets/drinks/mango.webp', './assets/drinks/coconut.webp', './assets/fonts/NanumPenScript-Latin.woff2', './assets/answer.wav', './assets/complete.wav'];
function Icon({
  type
}) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={type === 'save' ? 'M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4' : type === 'replay' ? 'M4 10a8 8 0 1 1 1 7M4 4v6h6' : type === 'off' ? 'm11 4-5 4H3v8h3l5 4Zm5 5 5 6m0-6-5 6' : type === 'on' ? 'm11 4-5 4H3v8h3l5 4ZM15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14' : 'm9 5 7 7-7 7'} /></svg>;
}
const DRINK_STATION_DOODLE = ["M16 70 C14.9 59 15.4 39 15.6 29 C15.8 23.7 18.5 21.5 23.2 21.4 L48.1 22 C53.6 22.2 56.1 24.8 55.7 30.4 L54.8 70.2", "M16 42.4 Q35.8 41.5 55.4 43.1", "M34.1 29.1 C30.1 28.6 29.7 35.3 33.6 35.6 C38 36.1 38.7 29.4 34.1 29.1 Z M33.8 33.1 L35.2 31.3", "M45.5 31.4 L46.1 31.9", "M28.1 43.2 L28.6 47.1 Q34 48.3 39.1 47.3 L39.5 43.3 M39.2 45.5 L49.1 46", "M33.6 48.2 L33.8 51.1", "M25.5 54.3 Q32.7 53.5 39.4 54.5 L38.9 61.8 Q37.8 65.5 33 65.4 Q27.7 65.2 26.5 61.5 Z", "M39.3 56.2 C46 54.7 45 62.3 39 61.5", "M22.8 68.7 Q33.1 69.7 43.5 68.9", "M15.9 70.4 L14.8 74.3 Q34.4 75.4 55.8 74.5 L54.7 70.3", "M66.6 46.3 Q77.6 45.1 89.5 46.6 L86.8 72.8 Q78.8 75.2 70 73.1 Z", "M69.4 55 Q77.7 56.3 87.5 54.9", "M78.8 53.6 L84.2 31.8 L90.4 30.1", "M73.4 60.1 L77.1 59.1 L78 63 L74.2 63.9 Z", "M9 79.3 Q42.4 78.2 92.5 79.7 M18.5 83.1 L18.2 86.8 M83.6 83.2 L84.1 86.1", "M45.7 12.9 L46.2 8.7 M53.2 15.4 L56.1 11.7 M60 20.3 L64.2 19"];
function DrinkStation() {
  return <span className="lemon-mark drink-station" aria-hidden="true"><svg className="drink-station-doodle" viewBox="0 0 100 94" fill="none" stroke="#2a3c56" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">{DRINK_STATION_DOODLE.map((d, i) => <path key={i} d={d} />)}</svg></span>;
}
function Stripes() {
  return <svg className="stripes" viewBox="0 0 350 580" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="#96afe1" strokeWidth="1.5" strokeLinecap="round">{Array.from({
        length: 9
      }, (_, i) => <path key={i} d={`M${20 + i * 40} -5 C${16 + i * 40} 110 ${24 + i * 40} 144 ${20 + i * 40} 216 S${17 + i * 40} 360 ${22 + i * 40} 420 S${18 + i * 40} 548 ${20 + i * 40} 586`} />)}</g></svg>;
}
function TicketOutline({
  alignEdges = false
}) {
  return <svg className="ticket-outline" viewBox={alignEdges ? "2.4 0 296.2 430" : "0 0 300 430"} preserveAspectRatio="none" aria-hidden="true"><path d="M3 9 17 8 18 16 32 17 34 7 52 8 53 15 68 14 70 5 91 7 92 13 108 12 110 6 132 7 133 14 149 13 151 5 171 6 172 12 190 12 191 4 215 6 217 13 232 12 234 4 253 5 255 11 272 9 273 3 296 4 298 420 278 423 276 415 261 414 259 424 237 422 235 415 220 416 219 425 196 423 195 417 179 419 177 427 154 424 152 417 137 419 135 427 113 425 112 419 97 419 94 428 73 426 71 420 54 420 52 428 31 426 30 419 15 421 14 428 4 426Z" fill="#faf6e9" stroke="#2a3c56" strokeWidth="1.2" strokeLinejoin="round" /></svg>;
}
function Ticket({
  children,
  className = '',
  alignEdges = false
}) {
  const content = useRef(null);
  const [density, setDensity] = useState(0);
  useEffect(() => {
    const el = content.current;
    const check = () => {
      const own = el.getBoundingClientRect();
      const overflow = el.scrollHeight > el.clientHeight + 2 || Array.from(el.children).some(child => {
        const b = child.getBoundingClientRect();
        return b.top < own.top - 1 || b.bottom > own.bottom + 1;
      });
      if (overflow) setDensity(value => Math.min(3, value + 1));
    };
    const root = el.closest('.game');
    if (root) root.dataset.expandedCopy = String(density === 3 && root.getBoundingClientRect().height <= 640);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    Array.from(el.children).forEach(child => observer.observe(child));
    return () => {
      observer.disconnect();
      if (root) delete root.dataset.expandedCopy;
    };
  }, [children, density]);
  return <section className={`ticket ${className}`}><TicketOutline alignEdges={alignEdges} /><div ref={content} className="ticket-content" data-density={density}>{children}</div></section>;
}
function PrepDrawing({
  action
}) {
  const paths = ['M10 14h22l-5 25H15Zm3 0V8h16v6m3 5h8l-4 13h-7M24 43v14m4-11v11', 'M15 42h30l-5 21H20Zm12-29 8-2 5 27-8 3ZM27 14l-3-7 7-2 3 6', 'M17 43h28l-5 20H22Zm15-33v25m0 0c-15 20 15 23 0 0Zm0 0c-5 22 6 22 0 0', 'M22 17h21l3 42H18Zm3 0V9h16v8m-24 9-5 7m38 5 5 7'];
  return <svg className={`prep-drawing action-${action}`} viewBox="0 0 64 72" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[action]} /></svg>;
}
function paintReceipt(canvas, drink, config, images) {
  const ctx = canvas.getContext('2d');
  ctx.font = '400 37px "Mocktail Hand"';
  const names = linesFor(ctx, drink.name, 316);
  ctx.font = '400 22px "Mocktail Hand"';
  const desc = linesFor(ctx, drink.description, 312);
  ctx.font = '400 36px "Mocktail Hand"';
  const heading = linesFor(ctx, config.texts.RES_ING, 316);
  const rows = drink.rows.map(row => {
    ctx.font = '400 25px "Mocktail Hand"';
    const amount = `${row.amount} ${row.unit}`;
    return {
      amount,
      lines: linesFor(ctx, row.name, Math.max(100, 300 - ctx.measureText(amount).width))
    };
  });
  const top = 54 + names.length * 35,
    height = 184;
  const rowStart = top + height + 28 + desc.length * 25 + 15 + 32 + heading.length * 38;
  const end = rows.reduce((y, row) => y + Math.max(29, row.lines.length * 28), rowStart);
  const pageHeight = Math.max(600, end + 24);
  canvas.width = 1200;
  canvas.height = pageHeight * 3;
  ctx.scale(3, 3);
  ctx.fillStyle = '#fff6e3';
  ctx.fillRect(0, 0, 400, pageHeight);
  ctx.strokeStyle = '#96afe1';
  ctx.lineWidth = 1.4;
  for (let x = 15; x < 400; x += 42) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x - 3, pageHeight * .32, x + 4, pageHeight * .6, x, pageHeight);
    ctx.stroke();
  }
  ctx.fillStyle = '#faf6e9';
  ctx.fillRect(22, 23, 356, pageHeight - 46);
  ctx.strokeStyle = '#2a3c56';
  ctx.lineWidth = 1;
  ctx.strokeRect(22, 23, 356, pageHeight - 46);
  ctx.fillStyle = '#2a3c56';
  ctx.font = '400 37px "Mocktail Hand"';
  ctx.textAlign = 'center';
  names.forEach((s, i) => ctx.fillText(s, 200, 67 + i * 37));
  const img = images[`IMG_${drink.id.toUpperCase()}`],
    width = height * img.width / img.height;
  ctx.drawImage(img, 200 - width / 2, top, width, height);
  ctx.font = '400 22px "Mocktail Hand"';
  let y = top + height + 28;
  desc.forEach(s => {
    ctx.fillText(s, 200, y);
    y += 25;
  });
  ctx.textAlign = 'left';
  y += 15;
  ctx.setLineDash([3, 4]);
  ctx.beginPath();
  ctx.moveTo(42, y);
  ctx.lineTo(358, y);
  ctx.stroke();
  ctx.setLineDash([]);
  y += 32;
  ctx.font = '400 36px "Mocktail Hand"';
  heading.forEach(s => {
    ctx.fillText(s, 42, y);
    y += 38;
  });
  for (const row of rows) {
    ctx.font = '400 25px "Mocktail Hand"';
    row.lines.forEach((s, i) => ctx.fillText(s, 42, y + i * 28));
    ctx.textAlign = 'right';
    ctx.fillText(row.amount, 358, y);
    ctx.textAlign = 'left';
    y += Math.max(29, row.lines.length * 28);
  }
}
const CSS = `
@font-face{font-family:'Mocktail Hand';src:url('./assets/fonts/NanumPenScript-Latin.woff2') format('woff2');font-weight:400;font-display:swap}
*{box-sizing:border-box}html,body,#root{background:#fff6e3}button{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}button:disabled{cursor:default}button:focus-visible{outline:2px solid #7799d9;outline-offset:3px}h1,h2,p{margin:0}svg,img{display:block}button svg{width:19px;height:19px;flex:none}
.game{width:100%;height:100%;position:relative;overflow:hidden;background:#fff6e3;color:#2a3c56;font:400 24px/1.15 'Mocktail Hand',sans-serif;font-synthesis:none;padding:calc(40px + env(safe-area-inset-top)) calc(25px + env(safe-area-inset-right)) calc(40px + env(safe-area-inset-bottom)) calc(25px + env(safe-area-inset-left));container-type:size}
.stripes{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.scene{width:100%;height:100%;max-width:390px;position:relative;margin:auto}.ticket{position:absolute;left:12px;right:12px;top:50%;height:calc(100% - 32px);max-height:490px;transform:translateY(-50%) rotate(-1deg);transform-origin:50% 50%;isolation:isolate}.ticket-outline{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:-1}.ticket-content{height:100%;padding:20px 18px;display:flex;flex-direction:column}.ticket-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px}.ticket-heading h1{font-size:34px;line-height:1.05;font-weight:400;overflow-wrap:anywhere}.lemon-mark{width:42px;height:42px;flex:none;transform:rotate(-5deg)}.meta{display:flex;align-items:center;justify-content:space-between;min-height:35px;gap:8px;font-size:23px}.sound{display:grid;place-items:center;background:none;border:0;width:44px;height:44px;padding:5px;flex:none}.rule{height:1px;flex:none;border:0;border-top:1.4px dashed #2a3c56;margin:7px 0 12px}.question{font-size:27px;line-height:1.16;font-weight:400;overflow-wrap:anywhere;min-height:55px;margin-bottom:8px;display:flex;align-items:center}.answers{display:flex;flex-direction:column;gap:2px;flex:1;justify-content:space-evenly;padding-right:9px}.answer{position:relative;display:flex;align-items:center;gap:9px;min-height:44px;padding:5px 0;border:0;background:none;text-align:left;font-size:24px;line-height:1.13;width:100%;isolation:isolate}.answer:disabled{opacity:1}.answer .label{position:relative;overflow-wrap:anywhere;max-width:calc(100% - 28px)}.choice-mark{border:1.3px solid #2a3c56;border-radius:48% 54% 46% 51%;width:16px;height:17px;flex:none;position:relative}.selected .choice-mark:after{content:'';position:absolute;width:7px;height:13px;border-right:1.7px solid #2a3c56;border-bottom:1.7px solid #2a3c56;transform:rotate(36deg);left:4px;top:-3px}.selected .label:before{content:'';position:absolute;inset:-4px -7px;border:1.4px solid #8ca9e6;border-radius:51% 46% 52% 45%;transform:rotate(-2deg);z-index:-1}.answer:active:not(:disabled){color:#6b89c2}.ticket-foot{border-top:1.4px dashed #2a3c56;height:6px;margin-top:12px;margin-right:20px;flex:none}
.home-ticket .ticket-content{justify-content:center;gap:19px;padding:27px 22px}.home-ticket .ticket-heading h1{font-size:48px}.home-copy{font-size:26px;line-height:1.2;max-width:240px;overflow-wrap:anywhere}.home-ticket .meta{position:absolute;right:14px;top:15px}.home-ticket .primary{align-self:flex-start;margin-top:18px;max-width:100%}.home-ticket .ticket-foot{margin-top:0}.primary,.secondary{min-height:44px;display:flex;align-items:center;justify-content:center;gap:7px;border:1.2px solid #2a3c56;border-radius:48% 5% 46% 6%/8% 45% 8% 47%;background:#f9f6e9;padding:8px 13px;font-size:25px;line-height:1.1;overflow-wrap:anywhere}.primary{border-color:#8ca9e6;background:#dce5fa}.primary:active,.secondary:active{transform:translateY(1px)}.home-ticket .primary{background:none;border-color:#2a3c56}.home-ticket .primary svg{width:16px}
.preparing-ticket .ticket-content{align-items:center;justify-content:center;gap:18px;text-align:center}.preparing-ticket h2{font-size:31px;font-weight:400;max-width:100%;overflow-wrap:anywhere}.prep-drawing{width:70px;height:85px;animation:prep 1.1s ease-in-out infinite}.action-1{animation-name:muddle}.action-2{animation-name:whisk}.action-3{animation-name:shake}.preparation-dots{display:flex;gap:10px}.preparation-dots i{width:4px;height:4px;border-radius:50%;background:#8ca9e6;animation:dot 1s infinite}.preparation-dots i:nth-child(2){animation-delay:.2s}.preparation-dots i:nth-child(3){animation-delay:.4s}
.result-scene .ticket{left:var(--result-tilt-inset,5px);right:var(--result-tilt-inset,5px);top:-5px;bottom:58px;height:auto;max-height:none;transform:rotate(-1.2deg)}.result-scene .ticket-content{padding:16px 20px 18px;gap:6px}.result-name{font-size:32px;line-height:1.12;font-weight:400;text-align:center;overflow-wrap:anywhere;flex:none}.result-hero{display:flex;flex-direction:row;gap:12px;align-items:center;justify-content:center;min-height:0;flex:1;margin-top:-12px}.result-photo{width:58%;height:100%;min-height:0;max-height:290px;object-fit:contain;object-position:center top;flex:none;transform:rotate(1.2deg)}.description{font-size:20px;line-height:1.15;flex:1;min-width:0;text-align:left;overflow-wrap:anywhere}.ingredients{font-size:24px;line-height:1.12;flex:none;border-top:1.2px dashed #2a3c56;padding-top:8px}.ingredients h3{margin:0 0 10px;font:inherit;font-size:34px;line-height:1}.ingredient{display:flex;gap:10px;align-items:baseline;justify-content:space-between;margin:1px 0;font-size:24px;line-height:1.12}.ingredient span:first-child{overflow-wrap:anywhere;min-width:0}.amount{white-space:nowrap;flex:none}.actions{position:absolute;bottom:0;left:0;right:0;display:flex;gap:10px;min-height:44px}.actions button{flex:1;min-width:0;font-size:24px;padding:7px 8px}.status{position:absolute;left:14px;right:14px;bottom:55px;font-size:19px;text-align:center;background:#faf6e9;z-index:4}.status:empty{display:none}.export-canvas{display:none}.message{position:relative;width:100%;height:100%;display:flex;flex-direction:column;gap:18px;align-items:center;justify-content:center;text-align:center}.config-note{position:absolute;bottom:8px;left:28px;right:28px;font-size:16px;text-align:center}
@keyframes prep{50%{transform:rotate(-13deg)}}@keyframes muddle{50%{transform:translateY(7px) rotate(4deg)}}@keyframes whisk{50%{transform:translateX(5px) rotate(9deg)}}@keyframes shake{25%{transform:rotate(-8deg) translateX(-3px)}75%{transform:rotate(8deg) translateX(3px)}}@keyframes dot{50%{opacity:.25;transform:translateY(-3px)}}
@container(max-height:445px){.ticket{height:calc(100% - 24px);left:12px;right:12px}.ticket-content{padding:17px 16px}.ticket-heading h1{font-size:30px;line-height:1.08}.lemon-mark{width:34px;height:34px}.meta{min-height:31px;font-size:22px}.question{font-size:25px;min-height:50px;margin-bottom:3px}.answer{font-size:22px;min-height:44px}.rule{margin:4px 0 9px}.ticket-foot{margin-top:6px}.result-scene .ticket{left:var(--result-tilt-inset,5px);right:var(--result-tilt-inset,5px);top:-5px;bottom:52px;height:auto}.result-scene .ticket-content{padding:14px 17px 18px;gap:5px}.result-name{font-size:28px}.result-hero{flex-direction:row;gap:10px}.result-photo{width:56%;height:100%;max-height:none;flex:none}.description{font-size:20px;text-align:left;flex:1;max-width:none}.ingredients{padding-top:6px}.ingredients,.ingredient{font-size:22px}.ingredients h3{font-size:30px;margin-bottom:8px}.ingredient{margin:1px 0}.actions{gap:7px}.actions button{font-size:21px}.home-ticket .ticket-content{gap:15px}.home-ticket .ticket-heading h1{font-size:43px}.home-copy{font-size:24px}.home-ticket .primary{margin-top:8px}}.game[data-compact="true"] .ticket{height:calc(100% - 24px);left:12px;right:12px}.game[data-compact="true"] .ticket-content{padding:17px 16px}.game[data-compact="true"] .ticket-heading h1{font-size:30px;line-height:1.08}.game[data-compact="true"] .lemon-mark{width:34px;height:34px}.game[data-compact="true"] .meta{min-height:31px;font-size:22px}.game[data-compact="true"] .question{font-size:25px;min-height:50px;margin-bottom:3px}.game[data-compact="true"] .answer{font-size:22px;min-height:44px}.game[data-compact="true"] .rule{margin:4px 0 9px}.game[data-compact="true"] .ticket-foot{margin-top:6px}.game[data-compact="true"] .result-scene .ticket{left:var(--result-tilt-inset,5px);right:var(--result-tilt-inset,5px);top:-5px;bottom:52px;height:auto}.game[data-compact="true"] .result-scene .ticket-content{padding:14px 17px 18px;gap:5px}.game[data-compact="true"] .result-name{font-size:28px}.game[data-compact="true"] .result-hero{flex-direction:row;gap:10px}.game[data-compact="true"] .result-photo{width:56%;height:100%;max-height:none;flex:none}.game[data-compact="true"] .description{font-size:20px;text-align:left;flex:1;max-width:none}.game[data-compact="true"] .ingredients{padding-top:6px}.game[data-compact="true"] .ingredients,.game[data-compact="true"] .ingredient{font-size:22px}.game[data-compact="true"] .ingredients h3{font-size:30px;margin-bottom:8px}.game[data-compact="true"] .ingredient{margin:1px 0}.game[data-compact="true"] .actions{gap:7px}.game[data-compact="true"] .actions button{font-size:21px}.game[data-compact="true"] .home-ticket .ticket-content{gap:15px}.game[data-compact="true"] .home-ticket .ticket-heading h1{font-size:43px}.game[data-compact="true"] .home-copy{font-size:24px}.game[data-compact="true"] .home-ticket .primary{margin-top:8px}
@container(max-height:520px){.result-hero{flex-direction:row;gap:10px}.result-photo{width:56%;height:100%;max-height:none;flex:none}.description{font-size:20px;text-align:left;flex:1;max-width:none}}.game[data-result-compact="true"] .result-hero{flex-direction:row;gap:10px}.game[data-result-compact="true"] .result-photo{width:56%;height:100%;max-height:none;flex:none}.game[data-result-compact="true"] .description{font-size:20px;text-align:left;flex:1;max-width:none}
@container(min-width:390px){.ticket-heading h1{font-size:38px}.question{font-size:30px}.answer{font-size:26px}.result-name{font-size:36px}.description{font-size:22px}.ingredient{font-size:25px}}.game[data-wide="true"] .ticket-heading h1{font-size:38px}.game[data-wide="true"] .question{font-size:30px}.game[data-wide="true"] .answer{font-size:26px}.game[data-wide="true"] .result-name{font-size:36px}.game[data-wide="true"] .description{font-size:22px}.game[data-wide="true"] .ingredient{font-size:25px}
.ticket-content[data-density]:not([data-density="0"]){gap:4px!important;padding:14px!important;justify-content:flex-start}.ticket-content[data-density]:not([data-density="0"])>*{flex-shrink:0}.ticket-content[data-density]:not([data-density="0"]) .ticket-heading h1{font-size:28px!important}.ticket-content[data-density]:not([data-density="0"]) .question{font-size:23px!important;min-height:0;display:block;margin-bottom:4px}.ticket-content[data-density]:not([data-density="0"]) .answers{justify-content:flex-start;gap:2px}.ticket-content[data-density]:not([data-density="0"]) .answer{font-size:20px!important;padding:4px 0;flex-shrink:0}.ticket-content[data-density]:not([data-density="0"]) .result-name{font-size:27px!important}.ticket-content[data-density]:not([data-density="0"]) .result-hero{margin-top:0;min-height:105px;flex-shrink:1}.ticket-content[data-density]:not([data-density="0"]) .description{font-size:18px!important}.ticket-content[data-density]:not([data-density="0"]) .ingredient{font-size:20px!important;line-height:1.08}.ticket-content[data-density]:not([data-density="0"]) .ingredients h3{font-size:28px;margin-bottom:6px;overflow-wrap:anywhere}.ticket-content[data-density]:not([data-density="0"]) .home-copy{font-size:22px}.ticket-content[data-density]:not([data-density="0"]) .ticket-foot{margin-top:3px}.ticket-content[data-density="2"] .lemon-mark,.ticket-content[data-density="3"] .lemon-mark{display:none}.quiz .ticket-content[data-density="2"] .ticket-heading,.quiz .ticket-content[data-density="3"] .ticket-heading{display:none}.home-ticket .ticket-content:not([data-density="0"]){justify-content:center;padding-top:54px!important}.game .ticket-content[data-density="3"] .answer{font-size:18px!important;line-height:1.08}.game .ticket-content[data-density="3"] .question{font-size:21px!important}.game .ticket-content[data-density="3"] .result-hero{min-height:80px}.game .ticket-content[data-density="3"] .ingredient{font-size:18px!important}
.game[data-expanded-copy="true"]{padding-top:12px;padding-bottom:12px}.game .ticket-content[data-density="3"] .result-photo{width:36%}.game .ticket-content[data-density="3"] .description{font-size:18px!important}.game .ticket-content[data-density="3"] .result-name{font-size:24px!important}.game .ticket-content[data-density="3"] .ingredients h3{font-size:24px!important}
.lemon-mark.drink-station{width:62px;height:58px;object-fit:contain;transform:rotate(4deg);pointer-events:none}.game[data-compact="true"] .lemon-mark.drink-station{width:50px;height:46px}
/* User-saved quiz placement; native responsive flow and result layout stay intact. */
.game.quiz .question{flex-shrink:0}
.game.quiz .ticket-heading h1{translate:0.295445px 20.146225px}
.game.quiz .count{translate:4.221632px 2.579070px}
.game.quiz .rule{translate:1.903947px 9.416663px}
.game.quiz .question{translate:1.153775px 8.560440px}
.game.quiz .answer:nth-child(1) .label{translate:0.676158px 0.970948px}
.game.quiz .drink-station{translate:-25.410502px 29.143964px;scale:1.67483871 1.67482759}
@media(max-width:389px){.game.quiz .ticket-heading h1{font-size:30px}.game.quiz .lemon-mark.drink-station{width:50px;height:46px;translate:.6px 29.143964px}}
.drink-station{position:relative}.drink-station-doodle{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.quiz-scene[data-answering="true"] .drink-station{animation:stickerCollage 320ms steps(1,end) 2}
/* Two cut-paper poses alternate directly: left, right, left, right. */
@keyframes stickerCollage{0%,100%{transform:translateX(-1px) rotate(-2deg)}50%{transform:translateX(1px) rotate(10deg)}}
/* Result motion only: existing layout and export geometry remain unchanged. */
.result-photo,.result-hero .description{animation:signatureStamp 540ms cubic-bezier(.2,.8,.2,1) both;transform-origin:50% 65%}.result-photo{animation-delay:120ms}.result-hero .description{animation-delay:280ms}.ingredients h3{animation:receiptLine 260ms ease-out 610ms both}.ingredient{animation:receiptLine 340ms cubic-bezier(.2,.7,.3,1) both;animation-delay:calc(760ms + var(--row-index,0)*110ms)}
@keyframes signatureStamp{0%{opacity:0;translate:0 -10px;scale:1.16;rotate:-1.5deg;filter:blur(1px)}44%{opacity:1;translate:0 0;scale:.985;rotate:.3deg;filter:blur(0)}70%{scale:1.008;rotate:-.15deg}100%{opacity:1;translate:0 0;scale:1;rotate:0deg;filter:blur(0)}}
@keyframes receiptLine{0%{opacity:0;translate:0 5px;clip-path:inset(0 0 100% 0)}100%{opacity:1;translate:0 0;clip-path:inset(0)}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;
function App() {
  const [config, setConfig] = useState(() => resolveConfig(DEFAULT_CONFIG));
  const [phase, setPhase] = useState('loading');
  const [images, setImages] = useState({});
  const [answers, setAnswers] = useState([]);
  const [selected, setSelected] = useState(null);
  const [status, setStatus] = useState('');
  const [warning, setWarning] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [cardReady, setCardReady] = useState(false);
  const saveLock = useRef(false);
  const lock = useRef(false),
    cardRef = useRef(null),
    rootRef = useRef(null),
    timers = useRef(new Set()),
    alive = useRef(true);
  const text = config.texts;
  const drinkId = answers.length === 5 ? chooseDrink(answers, VARIANT) : null;
  const drink = drinkId ? drinkData(config, drinkId) : null;
  const schedule = (callback, ms) => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      if (alive.current) callback();
    }, ms);
    timers.current.add(timer);
    return timer;
  };
  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current.clear();
  };
  useEffect(() => {
    alive.current = true;
    window.SFX?.register({
      answer: './assets/answer.wav',
      complete: './assets/complete.wav'
    });
    const hide = () => {
      if (document.hidden) window.SFX?.stopAll();
    };
    document.addEventListener('visibilitychange', hide);
    const element = rootRef.current;
    document.documentElement.lang = 'en';
    const observer = new ResizeObserver(entries => {
      const rect = entries[0].contentRect;
      element.dataset.compact = String(rect.height <= 445);
      element.dataset.wide = String(rect.width >= 390);
      element.dataset.resultCompact = String(rect.height <= 520);
      const tilt = Math.PI / 150;
      const sceneWidth = Math.min(rect.width, 390);
      const paperHeight = rect.height - (rect.height <= 445 ? 47 : 53);
      const paperWidth = (sceneWidth - paperHeight * Math.sin(tilt)) / Math.cos(tilt);
      element.style.setProperty('--result-tilt-inset', `${Math.max(0, (sceneWidth - paperWidth) / 2)}px`);
    });
    observer.observe(element);
    return () => {
      alive.current = false;
      clearTimers();
      observer.disconnect();
      document.removeEventListener('visibilitychange', hide);
      window.SFX?.stopAll();
    };
  }, []);
  useEffect(() => {
    let disposed = false,
      timedOut = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 1500);
    setPhase('loading');
    setStatus('');
    const boot = async () => {
      let raw = DEFAULT_CONFIG,
        fallback = false;
      try {
        const response = await fetch('./game.config.json', {
          cache: 'no-store',
          signal: controller.signal
        });
        if (!response.ok) throw new Error('Config unavailable');
        raw = await response.json();
        if (!raw || typeof raw !== 'object' || !Array.isArray(raw.texts)) throw new Error('Invalid config');
      } catch {
        if (disposed) return;
        fallback = true;
      } finally {
        clearTimeout(timeout);
      }
      if (disposed) return;
      const next = resolveConfig(raw);
      setConfig(next);
      setWarning(fallback || timedOut);
      try {
        const paths = {
          ...next.images
        };
        await document.fonts.load('400 30px \"Mocktail Hand\"');
        const cache = new Map();
        const loaded = await Promise.all(Object.entries(paths).map(async ([id, path]) => {
          if (!cache.has(path)) cache.set(path, loadImage(path));
          return [id, await cache.get(path)];
        }));
        if (!disposed) {
          setImages(Object.fromEntries(loaded));
          setPhase('quiz');
        }
      } catch {
        if (!disposed) setPhase('error');
      }
    };
    void boot();
    return () => {
      disposed = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);
  useEffect(() => {
    if (phase !== 'preparing') return undefined;
    let request,
      elapsed = 0,
      last;
    const tick = now => {
      if (last !== undefined && !document.hidden) elapsed += Math.min(80, now - last);
      last = now;
      if (elapsed >= config.tweaks.PREPARE_MS) {
        setPhase('result');
        lock.current = false;
        window.SFX?.playOnce('complete');
      } else request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [phase, config.tweaks.PREPARE_MS]);
  useEffect(() => {
    if (phase !== 'result' || !drinkId) return undefined;
    let cancelled = false;
    setCardReady(false);
    const render = async () => {
      try {
        await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 1500))]);
        if (cancelled) return;
        paintReceipt(cardRef.current, drinkData(config, drinkId), config, images);
        setCardReady(true);
      } catch {
        if (!cancelled) setStatus(text.CARD_TOO_LONG);
      }
    };
    void render();
    return () => {
      cancelled = true;
    };
  }, [phase, drinkId, config, images, text.CARD_TOO_LONG]);
  const begin = () => {
    if (saving) return;
    clearTimers();
    window.SFX?.stopAll();
    window.SFX?.reset();
    window.SFX?.unlock();
    lock.current = false;
    setAnswers([]);
    setSelected(null);
    setStatus('');
    setCardReady(false);
    setPhase('quiz');
  };
  const choose = option => {
    if (lock.current || phase !== 'quiz' || answers.length >= 5) return;
    lock.current = true;
    setSelected(option);
    window.SFX?.unlock();
    window.SFX?.play('answer');
    const next = answers.concat(option);
    // Finish the two-pose collage wiggle before changing the question.
    const feedbackMs = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 320 : 680;
    schedule(() => {
      setAnswers(next);
      setSelected(null);
      if (next.length === 5) setPhase('preparing');else lock.current = false;
    }, feedbackMs);
  };
  const save = () => {
    if (saveLock.current || !cardReady) return;
    if (typeof window.tt?.saveDataURL !== 'function') {
      try {
        const link = document.createElement('a');
        link.download = `my-mocktail-${VARIANT}-${drinkId}.png`;
        link.href = cardRef.current.toDataURL('image/png');
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          link.remove();
        }
        setStatus('');
      } catch {
        setStatus(text.SAVE_FAILED);
      }
      return;
    }
    saveLock.current = true;
    setSaving(true);
    setStatus(text.SAVING);
    let settled = false;
    const finish = success => {
      if (settled) return;
      settled = true;
      saveLock.current = false;
      clearTimeout(timer);
      timers.current.delete(timer);
      if (alive.current) {
        setSaving(false);
        setStatus(success ? text.SAVED : text.SAVE_FAILED);
      }
    };
    const timer = schedule(() => finish(false), 30000);
    try {
      window.tt.saveDataURL({
        dataURL: cardRef.current.toDataURL('image/png'),
        filename: `my-mocktail-${VARIANT}-${drinkId}`,
        extension: 'png',
        saveToAlbum: 'image',
        success: () => finish(true),
        fail: () => finish(false)
      });
    } catch {
      finish(false);
    }
  };
  return <main ref={rootRef} className={`game ${phase}`} data-phase={phase} data-drink={drinkId || ''} aria-label={text.TITLE}>
    <style>{CSS}</style><Stripes />
    {phase === 'loading' && <section className="message"><p>{text.LOADING}</p></section>}
    {phase === 'error' && <section className="message"><p role="alert">{text.ASSET_ERROR}</p><button className="secondary" onClick={() => setAttempt(attempt + 1)}>{text.RETRY}</button></section>}
    {phase === 'quiz' && <div className="scene quiz-scene" data-answering={selected !== null}><Ticket key={answers.length}><div className="ticket-heading"><h1>{text.TITLE}</h1><DrinkStation /></div><header className="meta"><span className="count" aria-label={`Question ${answers.length + 1} of 5`}>{answers.length + 1} / 5</span></header><div className="rule" /><h2 className="question" aria-live="polite">{text[`Q${answers.length + 1}_TEXT`]}</h2><div className="answers">{[0, 1, 2, 3].map(option => <button key={`${answers.length}-${option}`} className={`answer ${selected === option ? 'selected' : ''}`} data-option={option} aria-pressed={selected === option} disabled={selected !== null} onClick={event => {
            if (event.detail < 2) choose(option);
          }}><span className="choice-mark" aria-hidden="true" /><span className="label">{text[`Q${answers.length + 1}_O${option + 1}`]}</span></button>)}</div><div className="ticket-foot" /></Ticket></div>}
    {phase === 'preparing' && <div className="scene"><Ticket className="preparing-ticket"><PrepDrawing action={ACTIONS[drinkId]} /><h2>{text.PREPARING}</h2><div className="preparation-dots" aria-hidden="true"><i /><i /><i /></div></Ticket></div>}
    {phase === 'result' && <div className="scene result-scene"><Ticket alignEdges><h2 className="result-name">{drink.name}</h2><div className="result-hero"><img className="result-photo" src={config.images[`IMG_${drinkId.toUpperCase()}`]} alt={drink.name} /><p className="description">{drink.description}</p></div><div className="ingredients"><h3>{text.RES_ING}</h3>{drink.rows.map((row, i) => <div className="ingredient" key={i} style={{
            "--row-index": i
          }}><span>{row.name}</span><span className="amount">{row.amount} {row.unit}</span></div>)}</div></Ticket><div className="actions"><button className="secondary" disabled={saving} onClick={begin}><Icon type="replay" />{text.BTN_REPLAY}</button><button className="primary" disabled={saving || !cardReady} onClick={save}><Icon type="save" />{saving ? text.SAVING : text.BTN_SAVE}</button></div><p className="status" role="status">{status}</p><canvas ref={cardRef} className="export-canvas" aria-hidden="true" /></div>}
    {warning && phase === 'quiz' && answers.length === 0 && <p className="config-note" role="status">{text.CONFIG_WARNING}</p>}
  </main>;
}
createRoot(document.getElementById('root')).render(<App />);
document.documentElement.lang = "en";
