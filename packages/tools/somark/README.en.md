# SoMark

Parses PDFs, images, Word, PowerPoint and other files into full-text Markdown and JSON with coordinates. Use it for document Q&A, knowledge base ingestion, contract and report analysis, or table and formula extraction. Several files can be passed at once; they are parsed one after another.

The plugin has two tools:

- **SoMark Document Parser**: parses files.
- **SoMark Usage**: shows the remaining pages of the account and the pages each project used. The query consumes no pages.

## Quick start

1. In the workflow, open the system configuration, turn on file upload, and allow documents and images.
2. In the tool list, expand "SoMark" and add the "SoMark Document Parser" tool inside it. Open its activation dialog, choose the **SoMark site** and enter the API key. The site is all you choose; no service address is needed.
3. Set the tool's **Files** to a reference and pick the file links output of the workflow start node.
4. Reference the tool's **Parsing results** in the nodes that follow.

## Activation

**SoMark site** is a list. Choose by how you use SoMark:

- **Mainland China (somark.cn)**: a SoMark account in Mainland China. Needs an API key.
- **Global (somark.ai)**: a SoMark account outside Mainland China. Needs an API key.
- **OXR Free API**: a free trial without an account or API key. Up to 10 MB and 20 pages per file; only PDF, PNG, JPG, JPEG, BMP, TIF, TIFF and WebP, so no Word or PowerPoint; page rotation and word tracing have no effect.
- **Private deployment**: SoMark deployed by your company. Enter the **Private deployment address**, such as `https://your-domain.com/api/v1`, and an API key if the deployment needs one.

Leave **Private deployment address** blank for the first three.

**Allow usage queries** is off by default and does not affect parsing. See [Usage](#usage).

### Get or change the API key

- **Get an API key**: buy at [somark.cn/workbench/purchase](https://somark.cn/workbench/purchase) for Mainland China, or at [somark.ai/studio/purchase](https://somark.ai/studio/purchase) for Global. The key starts with `sk-` and must belong to the site you choose.
- **Change the settings**: click the activation button on the node to choose another site or replace the API key.

### Moving from the old "SoMark Document Parser" plugin

The old plugin, `SoMarkDocumentParser`, is deprecated. Workflows built with it keep running. To use the new features, change to this plugin:

1. Add "SoMark Document Parser" of this plugin as in [Quick start](#quick-start), activate it and fill in its inputs. Secrets of the old plugin are not carried over, so enter the API key again.
2. Point the nodes that follow to the **Parsing results** of the new node.
3. Run the workflow, and delete the old node once it works.

The Base URL of the old plugin tells you which site to choose:

- `https://somark.cn/api/v1`: **Mainland China (somark.cn)**
- `https://somark.ai/api/v1`: **Global (somark.ai)**
- Any other address: **Private deployment**, with that address under **Private deployment address**

## Parser inputs

Everything except **Files** can stay at its default.

- **Files**: Required. One or more PDF, image or Office files.
- **Output formats** (default: `json`, `markdown`): Choose only `markdown` if you just need the text.
- **Image format** (default: `url`): How images are returned: `url` for a link, `base64` for the image data, `none` to leave them out.
- **Formula format** (default: `latex`): `latex`, `mathml` or `ascii`.
- **Table format** (default: `html`): `markdown`, `html` or `image`. `html` suits tables with merged cells.
- **Chemical structure format** (default: `image`): Only `image` is supported.
- **Join text across pages** (default: Off): Joins paragraphs split by a page break.
- **Join tables across pages** (default: Off): Joins tables split by a page break.
- **Recognize heading levels** (default: Off): Recognizes H1, H2, H3 and other heading levels.
- **Return inline images** (default: Off): Returns images inside text paragraphs.
- **Return table images** (default: On): Returns images inside table cells.
- **Understand images** (default: On): Describes the images of the document in text.
- **Keep headers and footers** (default: Off): Keeps headers and footers in the result.
- **Page rotation** (default: Off): Turns sideways or upside-down pages upright before parsing, for scans and photos.
- **Word tracing** (default: Off): Adds the coordinates of every character to the JSON, to locate and highlight text in the original. Turned on by hand in the node only, never by the AI.

## Parser outputs

**Parsing results** (`results`) is an array with one item per file, in input order.

- `markdown` (string): Full text in Markdown. Empty if `markdown` was not selected.
- `json` (object): Structured result with coordinates. Empty object if `json` was not selected.
- `warning` (string): Present when the parse succeeded but a requested feature did not take effect.

When you use the results:

- Pass `markdown` to AI nodes. The JSON uses many tokens.
- With page rotation on, coordinates still refer to the original page; `orientation` of each page in the JSON has the angle.
- Word tracing always returns JSON, several times larger. Each item of `chars` in a text block is `[start, end, x1, y1, x2, y2]`: `content.slice(start, end)` is the text, and the last four numbers are its box in `page_size` pixels. For a block without `chars`, use its `bbox`.
- A private deployment must support page rotation and word tracing itself for them to take effect.

## Usage

First turn on **Allow usage queries** in the activation dialog and enter the API key. Both SoMark sites and private deployments can be queried. The OXR Free API has no account, so there is no usage to check.

> Once it is on, everyone who can run this tool sees the balance and all project names of the account that owns the API key. Keep this in mind before setting a system key for all users.

All inputs can stay blank:

- **Project ID**: such as `prj_60`. Counts only the used pages of this project. Leave blank to list every project.
- **Start date**: `YYYY-MM-DD`. Leave blank to count all history.
- **End date**: `YYYY-MM-DD`. Leave blank to count through today.

The project ID and the dates affect used pages only. Remaining pages are always those of the whole account.

Outputs:

- `remainingPaidPages` (number): Paid pages remaining
- `remainingFreePagesToday` (number): Free pages remaining today
- `remainingFreePagesThisMonth` (number): Free pages remaining this month
- `totalPages` (number): Pages used in total. Counts successful parses, free pages included.
- `projects` (object array): One item per project: `projectId`, `projectName`, `totalPages`. Pages of deleted or unassigned projects come as one item with a blank ID and name.

## Troubleshooting

- **Choose a SoMark site in the tool's secret settings**: Open the activation dialog and choose the SoMark site.
- **API Key is required when using the SoMark API**: Enter the API key, or choose OXR Free API.
- **Invalid or missing API key**: Check that the key is complete and belongs to the chosen site.
- **This API key is not bound to a project**: Choose a project for the key in the SoMark workbench.
- **Insufficient page balance**: Top up in the SoMark workbench.
- **The OXR Free API does not take the file, or it is over 10 MB or 20 pages**: Use a smaller file, or choose Mainland China (somark.cn) or Global (somark.ai).
- **Usage queries are turned off**: Turn on **Allow usage queries** in the activation dialog.
- **The service answered with a redirect**: To protect the API key, the tool does not follow redirects. Enter the final address under **Private deployment address**, for example with `https://` instead of `http://`.
- **Downloading the file took longer than 120s**: Check the network between the plugin service and the file link.
- **SoMark is busy**: The tool has already retried. Try again later or lower the workflow concurrency.

Also note:

- **Several files**: if one file fails, the whole node reports an error. In the message, `[0]` is the first file and `[1]` the second.
- **Time**: each file may take up to 10 minutes. Files are parsed one after another, so the total grows with their number.
- **File type**: SoMark tells the type from the file extension. If you enter file links yourself, the link or the download response must contain a file name with its extension.

## Development

```bash
pnpm install
pnpm run test
pnpm run build
pnpm run pack
```
