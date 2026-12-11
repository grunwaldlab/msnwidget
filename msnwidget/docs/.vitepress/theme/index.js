import DefaultTheme from "vitepress/theme";
import MsnWidgetDemo from "./MsnWidgetDemo.vue";
import "./custom.css";

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component("MsnWidgetDemo", MsnWidgetDemo);
  },
};
