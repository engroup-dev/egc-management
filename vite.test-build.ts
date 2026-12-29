import { testBuildConfigFor } from "./src/config/testBuildConfig";

/** Shared by the main and renderer Vite configs; see testBuildConfigFor. */
export const testBuildConfig = () => testBuildConfigFor(__dirname);
