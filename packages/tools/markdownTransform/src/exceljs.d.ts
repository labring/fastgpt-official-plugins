declare module "exceljs/dist/exceljs.min.js" {
  import type * as ExcelJSNamespace from "exceljs";
  const ExcelJS: typeof ExcelJSNamespace;
  export default ExcelJS;
}
