import DefaultTheme from "vitepress/theme";
import InteractiveExample from "./InteractiveExample.vue";
import MsnWidgetDemo from "./MsnWidgetDemo.vue";
import "./custom.css";

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component("InteractiveExample", InteractiveExample);
    app.component("MsnWidgetDemo", MsnWidgetDemo);
  },
};
