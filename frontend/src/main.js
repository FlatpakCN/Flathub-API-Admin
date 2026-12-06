/**
 * 应用入口
 */
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import {
  Alert, AutoComplete, Badge, Button, Card, Checkbox, Col, ConfigProvider,
  DatePicker, Descriptions, Divider, Drawer, Dropdown, Empty, Form, Input,
  Layout, List, Menu, Modal, PageHeader, Popconfirm, Progress, Radio, Result,
  Row, Select, Skeleton, Space, Spin, Statistic, Switch, Table, Tabs, Tag, Tooltip,
  Typography, Upload,
} from 'ant-design-vue';
import 'ant-design-vue/dist/reset.css';

import App from './App.vue';
import router from './router';

const app = createApp(App);

app.use(createPinia());
app.use(router);
for (const component of [
  Alert, AutoComplete, Badge, Button, Card, Checkbox, Col, ConfigProvider,
  DatePicker, Descriptions, Divider, Drawer, Dropdown, Empty, Form, Input,
  Layout, List, Menu, Modal, PageHeader, Popconfirm, Progress, Radio, Result,
  Row, Select, Skeleton, Space, Spin, Statistic, Switch, Table, Tabs, Tag, Tooltip,
  Typography, Upload,
]) {
  app.use(component);
}

app.mount('#app');
