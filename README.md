# Fare

A calorie and macro diary.

https://harsh.bet/fare/

## What it does

- Log foods by meal, by serving or by weight. Search USDA foods and restaurant menus as you type, and packaged foods or barcodes through Open Food Facts.
- Foods you log often come up first for that meal and time of day.
- Goals start at the FDA daily values and can be changed or turned off.
- A switch hides meat and fish. Eggs and dairy stay.
- History, averages, and a CSV export.
- Works offline and installs as an app. The diary is saved in the browser, with a backup file. Sync is only set up for the site owner.

## Run it

```sh
npm ci
npm run dev
```

Checks before publishing:

```sh
npm test
npm run test:rules   # needs the Firestore emulator
npm run typecheck
npm run build
```

## Food data

| Source | Where |
| --- | --- |
| USDA FoodData Central, FNDDS 2021-2023 (public domain) | `src/food-catalog/usda-foods.json`, built by `scripts/build-usda-catalog.py` |
| Restaurant nutrition guides, copied by hand with the date checked | `src/breakdown/data/` (meat and fish items are in `meat.json`) |
| Open Food Facts, for packaged foods and barcodes | `src/open-food-facts.ts` |
| FatSecret brand search, owner only | `src/fatsecret.ts`, `functions/` |

`src/diet.ts` decides whether a food name is vegetarian. `src/diet-choice.ts` holds the person's choice, which stays on the device.

Every diary entry stores its own copy of the nutrition numbers, so later changes to a food never change a past day.

### Brand search

Locally, put the FatSecret key and secret in `~/.config/fare/fatsecret.env` (never in git) and run `npm run fatsecret-proxy` next to `npm run dev`. In production it goes through the `fatsecretSearch` Cloud Function, which only accepts the owner's account.

## Sync

Foods, meals and entries are separate Firestore documents under `fare_users/{uid}`, merged by `updatedAt`. Deleted items leave a marker so an offline device can't bring them back.

`firestore.rules` is shared by several apps in the same Firebase project. Deploying it replaces the rules for all of them, so keep it identical across those repositories.

## Deploy

A push to `main` runs the checks and publishes to GitHub Pages. It does not deploy the Firestore rules.
