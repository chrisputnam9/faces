<script>
	import {
		dataSyncMessage,
		dataSyncMessageShow,
		dataSyncMessageType
	} from '$lib/stores/data_stores';

	let message = '\u00A0';

	$: message = $dataSyncMessageShow ? $dataSyncMessage : '\u00A0';
</script>

<span class="alert {$dataSyncMessageType}" role="contentinfo">
	{message}
</span>

<style>
	.alert.info,
	.alert.information,
	.alert.informational {
		color: #8db5ff;
	}

	.alert.success {
		color: #99ff8d;
	}

	.alert.error {
		color: #ff8d8d;
	}

	.alert.warning,
	.alert.warn {
		color: #ffd18d;
	}
</style>
